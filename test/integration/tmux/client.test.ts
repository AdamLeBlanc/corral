import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { sanitizeSessionName } from '../../../src/tmux/client';
import type { CorralTags } from '../../../src/tmux/types';
import { withTmux } from '../../helpers/tmux';

const NAME = sanitizeSessionName('my.repo:feat x');
const cwd = tmpdir();

async function waitFor(cond: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('condition not met');
}

describe('sanitizeSessionName', () => {
  it('replaces dots/colons and collapses whitespace', () => {
    expect(sanitizeSessionName('  a.b:c   d ')).toBe('a-b-c-d');
    expect(sanitizeSessionName('a\\037b')).toBe('a-037b');
    expect(NAME).toBe('my-repo-feat-x');
  });
});

describe('TmuxClient operations', () => {
  it('creates a session with env and sanitized name', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: { CORRAL_ID: 'u1' } });
      expect(sid).toMatch(/^\$\d+$/);
      expect(await c.run(['show-environment', '-t', sid, 'CORRAL_ID'])).toBe('CORRAL_ID=u1\n');
      expect((await c.snapshot()).sessions.find((s) => s.id === sid)?.name).toBe('my-repo-feat-x');
    }));

  it('creates windows, splits panes, renames and kills', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {}, windowName: 'first' });
      const wid = await c.newWindow({ target: sid, cwd, name: 'w2', command: ['sh', '-c', 'sleep 30'] });
      expect(wid).toMatch(/^@\d+$/);
      let snap = await c.snapshot();
      expect(snap.windows.find((w) => w.id === wid)?.name).toBe('w2');
      const pane = snap.panes.find((p) => p.windowId === wid)!;
      // Until the forked child execs, its process name is still "tmux".
      await waitFor(async () =>
        /sleep|sh/.test((await c.snapshot()).panes.find((p) => p.id === pane.id)?.currentCommand ?? ''),
      );

      const pid = await c.splitPane({ target: pane.id, direction: 'horizontal', cwd });
      expect(pid).toMatch(/^%\d+$/);
      snap = await c.snapshot();
      expect(snap.panes.filter((p) => p.windowId === wid)).toHaveLength(2);

      await c.renameWindow(wid, 'renamed');
      snap = await c.snapshot();
      expect(snap.windows.find((w) => w.id === wid)?.name).toBe('renamed');

      await c.killPane(pid);
      snap = await c.snapshot();
      expect(snap.panes.filter((p) => p.windowId === wid)).toHaveLength(1);

      await c.killWindow(wid);
      snap = await c.snapshot();
      expect(snap.windows.find((w) => w.id === wid)).toBeUndefined();
    }));

  it('sets tags readable through the snapshot', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      const tags: CorralTags = { id: 'u1', provider: 'claude', worktree: '/w/t', repo: '/w/r', branch: 'feat/x', base: 'main', hooks: 'claude-settings' };
      await c.setTags(sid, tags);
      const s = (await c.snapshot()).sessions.find((x) => x.id === sid)!;
      expect(s.tags).toEqual(tags);
      expect(s.isView).toBe(false);
    }));

  it('sets and gets options', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      const paneId = (await c.snapshot()).panes.find((p) => p.sessionId === sid)!.id;
      expect(await c.getOption('pane', paneId, 'remain-on-exit')).toBeNull();
      await c.setOption({ scope: 'pane', target: paneId, name: 'remain-on-exit', value: 'on' });
      expect(await c.getOption('pane', paneId, 'remain-on-exit')).toBe('on');
    }));

  it('distinguishes an empty option from an unset one', () =>
    withTmux(async (c) => {
      await c.newSession({ name: NAME, cwd, env: {} });
      expect(await c.getOption('global', undefined, '@corral_x')).toBeNull();
      await c.setOption({ scope: 'global', name: '@corral_x', value: '' });
      expect(await c.getOption('global', undefined, '@corral_x')).toBe('');
    }));

  it('creates a grouped view session sharing windows', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      const vid = await c.newGroupedSession({ groupTarget: sid, name: `${NAME}-view` });
      const snap = await c.snapshot();
      expect(snap.sessions.find((s) => s.id === vid)?.isView).toBe(true);
      const ids = (id: string) => snap.windows.filter((w) => w.sessionId === id).map((w) => w.id).sort();
      expect(ids(vid)).toEqual(ids(sid));
      expect(ids(vid).length).toBeGreaterThan(0);
    }));

  // Behaviour check only: tmux tries an exact name before a prefix, so this also passes with a plain
  // `name:` target. The unit argv test is what guards the exact `=name:` target.
  it('leaves a session whose name extends the view name untagged', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      const other = await c.newSession({ name: `${NAME}-viewx`, cwd, env: {} });
      const vid = await c.newGroupedSession({ groupTarget: sid, name: `${NAME}-v` });
      const snap = await c.snapshot();
      expect(snap.sessions.filter((s) => s.isView).map((s) => s.id)).toEqual([vid]);
      expect(snap.sessions.find((s) => s.id === other)?.isView).toBe(false);
    }));

  it('respawns a dead pane', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      // Set before the short-lived command starts so it can't exit (and vanish) first.
      await c.run(['set-option', '-w', '-g', 'remain-on-exit', 'on']);
      const wid = await c.newWindow({ target: sid, cwd, command: ['sh', '-c', 'exit 3'], detached: true });
      const pane = (await c.snapshot()).panes.find((p) => p.windowId === wid)!;
      await waitFor(async () => (await c.snapshot()).panes.find((p) => p.id === pane.id)?.dead === true);
      await c.respawnPane(pane.id, ['sh', '-c', 'sleep 30']);
      expect((await c.snapshot()).panes.find((p) => p.id === pane.id)?.dead).toBe(false);
    }));

  it('runs a session hook for new windows', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      await c.setHook(sid, 'after-new-window', 'set -w @corral_hooked 1');
      const wid = await c.newWindow({ target: sid, cwd });
      await waitFor(async () => (await c.getOption('window', wid, '@corral_hooked')) === '1');
    }));

  it('captures pane output', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      const wid = await c.newWindow({ target: sid, cwd, command: ['sh', '-c', 'echo corral-capture-marker; sleep 30'] });
      const paneId = (await c.snapshot()).panes.find((p) => p.windowId === wid)!.id;
      await waitFor(async () => (await c.capturePane(paneId, 50)).includes('corral-capture-marker'));
    }));

  it('selects a window', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      const first = (await c.snapshot()).windows.find((w) => w.sessionId === sid)!.id;
      const second = await c.newWindow({ target: sid, cwd });
      await c.selectWindow(first);
      const snap = await c.snapshot();
      expect(snap.windows.find((w) => w.id === first)?.active).toBe(true);
      expect(snap.windows.find((w) => w.id === second)?.active).toBe(false);
    }));

  it('selects a pane', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      const original = (await c.snapshot()).panes.find((p) => p.sessionId === sid)!.id;
      const split = await c.splitPane({ target: original, direction: 'vertical', cwd });
      await c.selectPane(original);
      const snap = await c.snapshot();
      expect(snap.panes.find((p) => p.id === original)?.active).toBe(true);
      expect(snap.panes.find((p) => p.id === split)?.active).toBe(false);
    }));

  it('toggles pane zoom', () =>
    withTmux(async (c) => {
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      const original = (await c.snapshot()).panes.find((p) => p.sessionId === sid)!.id;
      await c.splitPane({ target: original, direction: 'vertical', cwd });
      const zoomed = async () => (await c.snapshot()).panes.find((p) => p.id === original)?.zoomed;
      await c.toggleZoom(original);
      expect(await zoomed()).toBe(true);
      await c.toggleZoom(original);
      expect(await zoomed()).toBe(false);
    }));

  it('kills a session', () =>
    withTmux(async (c) => {
      const keep = await c.newSession({ name: 'keep', cwd, env: {} });
      const sid = await c.newSession({ name: NAME, cwd, env: {} });
      await c.killSession(sid);
      expect((await c.snapshot()).sessions.map((s) => s.id)).toEqual([keep]);
    }));
});
