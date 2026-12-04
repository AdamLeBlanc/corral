import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Provider } from '../../src/config/providers';
import { createManagedSession, relaunchAgent, restoreSession, type LauncherDeps, type LaunchRequest } from '../../src/services/sessionLauncher';
import { Registry } from '../../src/state/registry';
import { TmuxClient } from '../../src/tmux/client';
import { cleanupRepos, makeRepo } from '../helpers/git';
import { withTmux } from '../helpers/tmux';

afterEach(cleanupRepos);

const fake: Provider = {
  id: 'fake', label: 'Fake', command: 'sh', args: ['-c', 'echo started; sleep 60'],
  newSessionArgs: [], resumeArgs: [], env: { PROV: 'p' }, hooks: { type: 'none' }, waitingPatterns: [],
};

async function setup(tmux: TmuxClient) {
  const repo = await makeRepo();
  const stateDir = await mkdtemp(join(tmpdir(), 'corral-launch-'));
  let n = 0;
  const d: LauncherDeps = {
    tmux, registry: new Registry(stateDir), stateDir, notifierPath: '/n.sh', defaults: [], remoteControl: false,
    shell: '/bin/sh', uuid: () => `id-${++n}`,
  };
  const req = (o: Partial<LaunchRequest> = {}): LaunchRequest => ({
    provider: fake, repo, worktree: repo, branch: 'main', base: 'main', sessionName: 'my.sess',
    gpu: { mode: 'unset' }, extraEnv: {}, runSetupCommand: false, ...o,
  });
  return { d, req };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function capture(tmux: TmuxClient, sessionId: string, needle: string): Promise<string> {
  let out = '';
  for (let i = 0; i < 50; i++) {
    const snap = await tmux.snapshot();
    const p = snap.panes.find((x) => x.sessionId === sessionId && x.isAgent);
    if (p) out = await tmux.capturePane(p.id, 50);
    if (out.includes(needle)) return out;
    await wait(100);
  }
  return out;
}

describe('createManagedSession', () => {
  it('creates a tagged session with env, output and registry entry', () =>
    withTmux(async (c) => {
      const { d, req } = await setup(c);
      const r = await createManagedSession(d, req({ gpu: { mode: 'ids', ids: [1] } }));
      expect(r.corralId).toBe('id-1');
      const snap = await c.snapshot();
      const s = snap.sessions.find((x) => x.id === r.sessionId)!;
      expect(s.name).toBe('my-sess');
      expect(s.tags).toMatchObject({ id: 'id-1', provider: 'fake', branch: 'main', base: 'main', hooks: 'none' });
      const env = await c.run(['show-environment', '-t', r.sessionId]);
      expect(env).toContain('CORRAL_ID=id-1');
      expect(env).toContain('CUDA_VISIBLE_DEVICES=1');
      expect(await capture(c, r.sessionId, 'started')).toContain('started');
      const e = await d.registry.get('id-1');
      expect(e).toMatchObject({ id: 'id-1', sessionName: 'my-sess', provider: 'fake' });
      expect(e!.env).toEqual({ CUDA_VISIBLE_DEVICES: '1' });
      expect(env).toContain('PROV=p');
    }));

  it('suffixes duplicate session names', () =>
    withTmux(async (c) => {
      const { d, req } = await setup(c);
      await createManagedSession(d, req());
      const b = await createManagedSession(d, req());
      const snap = await c.snapshot();
      expect(snap.sessions.find((x) => x.id === b.sessionId)!.name).toBe('my-sess-2');
    }));

  it('creates a setup window when requested', () =>
    withTmux(async (c) => {
      const { d, req } = await setup(c);
      const r = await createManagedSession(d, req({ runSetupCommand: true, setupCommand: 'echo hi; sleep 30' }));
      const snap = await c.snapshot();
      expect(snap.windows.filter((w) => w.sessionId === r.sessionId).map((w) => w.name)).toContain('setup');
    }));
});

describe('restoreSession', () => {
  it('falls back to a fresh launch when resume exits non-zero', () =>
    withTmux(async (c) => {
      const { d, req } = await setup(c);
      const p: Provider = {
        ...fake,
        args: ['-c', 'if [ "$1" = resume ]; then exit 1; fi; echo fresh; sleep 60', 'sh'],
        resumeArgs: ['resume'],
      };
      const first = await createManagedSession(d, req({ provider: p }));
      const entry = (await d.registry.get(first.corralId))!;
      await c.killSession(first.sessionId);
      const sid = await restoreSession(d, entry, p);
      const out = await capture(c, sid, 'fresh');
      expect(out).toContain('fresh');
      const pane = (await c.snapshot()).panes.find((x) => x.sessionId === sid && x.isAgent)!;
      expect(pane.dead).toBe(false);
    }));

  it('recomputes CORRAL/provider env, keeps user env and createdAt', () =>
    withTmux(async (c) => {
      const { d, req } = await setup(c);
      const first = await createManagedSession(d, req({ gpu: { mode: 'ids', ids: [2] }, extraEnv: { MINE: 'x' } }));
      const entry = (await d.registry.get(first.corralId))!;
      expect(entry.env).toEqual({ CUDA_VISIBLE_DEVICES: '2', MINE: 'x' });
      await c.killSession(first.sessionId);
      const newState = await mkdtemp(join(tmpdir(), 'corral-launch2-'));
      const sid = await restoreSession({ ...d, stateDir: newState }, { ...entry, createdAt: 12345 }, { ...fake, env: { PROV: 'new' } });
      const env = await c.run(['show-environment', '-t', sid]);
      expect(env).toContain(`CORRAL_STATE_DIR=${newState}`);
      expect(env).toContain('CORRAL_ID=id-1');
      expect(env).toContain('PROV=new');
      expect(env).toContain('CUDA_VISIBLE_DEVICES=2');
      expect(env).toContain('MINE=x');
      const after = (await d.registry.get(first.corralId))!;
      expect(after.createdAt).toBe(12345);
      expect(after.env).toEqual({ CUDA_VISIBLE_DEVICES: '2', MINE: 'x' });
    }));

  it('does not relaunch a live id', () =>
    withTmux(async (c) => {
      const { d, req } = await setup(c);
      const first = await createManagedSession(d, req());
      const entry = (await d.registry.get(first.corralId))!;
      const sid = await restoreSession(d, entry, fake);
      expect(sid).toBe(first.sessionId);
      expect((await c.snapshot()).sessions).toHaveLength(1);
    }));
});

describe('cgroup wrapping', () => {
  it('wraps the agent and setup window when cgroupScript is set', () =>
    withTmux(async (c) => {
      const { d, req } = await setup(c);
      const dir = await mkdtemp(join(tmpdir(), 'corral-cg-'));
      const log = join(dir, 'log');
      const script = join(dir, 'cg.sh');
      // Not executable: the helper runs through /bin/sh, so its mode doesn't matter.
      await writeFile(script, `#!/bin/sh\necho "$*" >> '${log}'\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n`, { mode: 0o644 });
      d.cgroupScript = script;
      const lines = async (n: number): Promise<string[]> => {
        let l: string[] = [];
        for (let i = 0; i < 50; i++) {
          l = (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean);
          if (l.length >= n) break;
          await wait(100);
        }
        return l;
      };
      const r = await createManagedSession(d, req({ runSetupCommand: true, setupCommand: 'echo setup' }));
      const l = await lines(2);
      expect(l).toHaveLength(2);
      expect(l.filter((x) => x.startsWith('id-1 -- /bin/sh -lc'))).toHaveLength(1);
      expect(l.filter((x) => x.startsWith('--join-only --wait id-1 -- /bin/sh -lc echo setup'))).toHaveLength(1);
      expect(await capture(c, r.sessionId, 'started')).toContain('started');

      const pane0 = (await c.snapshot()).panes.find((x) => x.sessionId === r.sessionId && x.isAgent)!;
      await relaunchAgent(d, pane0.id, fake, { corralId: r.corralId, sessionName: 'my_sess' });
      const l3 = await lines(3);
      expect(l3).toHaveLength(3);
      expect(l3.filter((x) => x.startsWith('id-1 -- /bin/sh -lc'))).toHaveLength(2);
    }));
});

describe('relaunchAgent', () => {
  it('respawns a dead agent pane, falling back to a fresh launch when resume fails', () =>
    withTmux(async (c) => {
      const { d, req } = await setup(c);
      const p: Provider = {
        ...fake,
        args: ['-c', 'if [ "$1" = resume ]; then exit 1; fi; echo fresh; sleep 60', 'sh'],
        resumeArgs: ['resume'],
      };
      const first = await createManagedSession(d, req({ provider: p, gpu: { mode: 'none' } }));
      // Wait until the first (non-resume) agent is running, then kill it so the pane is dead.
      await capture(c, first.sessionId, 'fresh');
      await c.run(['set-option', '-t', first.sessionId, 'remain-on-exit', 'on']);
      const pane0 = (await c.snapshot()).panes.find((x) => x.sessionId === first.sessionId && x.isAgent)!;
      await c.run(['respawn-pane', '-k', '-t', pane0.id, 'sh', '-c', 'exit 3']);
      for (let i = 0; i < 50; i++) {
        const dead = (await c.snapshot()).panes.find((x) => x.id === pane0.id)?.dead;
        if (dead) break;
        await wait(100);
      }
      expect((await c.snapshot()).panes.find((x) => x.id === pane0.id)!.dead).toBe(true);
      await relaunchAgent(d, pane0.id, p, { corralId: first.corralId, sessionName: 'my_sess' });
      const out = await capture(c, first.sessionId, 'fresh');
      expect(out).toContain('fresh');
      const pane = (await c.snapshot()).panes.find((x) => x.id === pane0.id)!;
      expect(pane.dead).toBe(false);
    }));
});
