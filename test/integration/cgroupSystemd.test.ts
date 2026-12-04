import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { probeCgroupDelegation } from '../../src/env/cgroup';
import { withTmux } from '../helpers/tmux';

// Real systemd: these run only where a user manager can create a delegated, memory-capable scope.
const script = path.resolve('resources/corral-cgroup.sh');
const supported = (await probeCgroupDelegation()).ok;

/** The test process's environment without TMUX/TMUX_PANE, so nothing reaches the user's tmux server. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.TMUX;
  delete env.TMUX_PANE;
  delete env.CORRAL_CGROUP_PARENT;
  delete env.CORRAL_CGROUP_ROOT;
  delete env.CORRAL_CGROUP_DEBUG;
  return env;
}

let ids: string[] = [];
let holders: ChildProcess[] = [];

function newId(): string {
  const id = `test-${randomBytes(6).toString('hex')}`;
  ids.push(id);
  return id;
}

function wrap(args: string[]) {
  return spawnSync('sh', [script, ...args], { env: cleanEnv(), encoding: 'utf8', timeout: 15000 });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits until the scope is active and its holder has moved into `supervisor`, so a join can't race it. */
async function waitHeld(id: string): Promise<void> {
  const unit = `corral-${id}.scope`;
  for (let i = 0; i < 50; i++) {
    const cg = spawnSync('systemctl', ['--user', 'show', '--property=ControlGroup', '--value', unit], { encoding: 'utf8' }).stdout.trim();
    const procs = cg ? path.join('/sys/fs/cgroup', cg, 'supervisor', 'cgroup.procs') : '';
    const active = spawnSync('systemctl', ['--user', 'is-active', '--quiet', unit]).status === 0;
    if (active && procs && existsSync(procs) && readFileSync(procs, 'utf8').trim()) return;
    await sleep(100);
  }
  throw new Error(`${unit} never held a process in supervisor`);
}

/** Starts the wrapper around `sleep 30` in the background; it holds the scope until stopped. */
async function holdScope(id: string): Promise<void> {
  const child = spawn('sh', [script, id, '--', 'sleep', '30'], { env: cleanEnv(), stdio: 'ignore' });
  holders.push(child);
  await waitHeld(id);
}

afterEach(() => {
  // Test-only cleanup: stops only the scopes this file created.
  for (const id of ids) spawnSync('systemctl', ['--user', 'stop', `corral-${id}.scope`], { stdio: 'ignore' });
  for (const child of holders) child.kill();
  ids = [];
  holders = [];
});

const cgroupLine = (out: string) => out.split('\n').find((l) => l.startsWith('0::')) ?? '';

describe.skipIf(!supported)('corral-cgroup.sh against real systemd', () => {
  it('create puts the command in supervisor', () => {
    const id = newId();
    const r = wrap([
      id, '--', 'sh', '-c',
      'cat /proc/self/cgroup; echo "P=$CORRAL_CGROUP_PARENT"; cat "$CORRAL_CGROUP_PARENT/cgroup.subtree_control"',
    ]);
    expect(r.status).toBe(0);
    expect(cgroupLine(r.stdout)).toMatch(new RegExp(`/corral-${id}\\.scope/supervisor$`));
    expect(r.stdout).toMatch(/^P=.+$/m);
    expect(r.stdout).toMatch(/\bmemory\b/);
  });

  it('a job cgroup can be created and measured', () => {
    const id = newId();
    const job = [
      'set -e',
      'J="$CORRAL_CGROUP_PARENT/job-1"',
      'mkdir "$J"',
      // The child moves itself into job-1, then touches a 50 MB buffer.
      `sh -c 'echo $$ > "$1/cgroup.procs" && exec dd if=/dev/zero of=/dev/null bs=50M count=1 2>/dev/null' job "$J"`,
      'echo "peak=$(cat "$J/memory.peak")"',
      'rmdir "$J"',
    ].join('\n');
    const r = wrap([id, '--', 'sh', '-c', job]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const peak = Number(/peak=(\d+)/.exec(r.stdout)?.[1] ?? 0);
    expect(peak).toBeGreaterThan(40 * 1024 * 1024);
  });

  it('restarted agent joins the existing scope', async () => {
    const id = newId();
    await holdScope(id);
    const r = wrap([id, '--', 'cat', '/proc/self/cgroup']);
    expect(r.status).toBe(0);
    expect(cgroupLine(r.stdout)).toMatch(new RegExp(`/corral-${id}\\.scope/supervisor$`));
  });

  it('join-only joins a live scope', async () => {
    const id = newId();
    await holdScope(id);
    const r = wrap(['--join-only', id, '--', 'sh', '-c', 'cat /proc/self/cgroup; echo "P=$CORRAL_CGROUP_PARENT"']);
    expect(r.status).toBe(0);
    expect(cgroupLine(r.stdout)).toMatch(new RegExp(`/corral-${id}\\.scope/supervisor$`));
    expect(r.stdout).toMatch(new RegExp(`^P=.*/corral-${id}\\.scope$`, 'm'));
  });

  it('join-only --wait started right after the creator still joins', async () => {
    // Like the setup window, opened right after the agent's launch: no waiting for the scope first.
    const id = newId();
    const holder = spawn('sh', [script, id, '--', 'sleep', '30'], { env: cleanEnv(), stdio: 'ignore' });
    holders.push(holder);
    const r = spawnSync(
      'sh',
      [script, '--join-only', '--wait', id, '--', 'sh', '-c', 'cat /proc/self/cgroup; echo "P=$CORRAL_CGROUP_PARENT"'],
      { env: cleanEnv(), encoding: 'utf8', timeout: 15000 },
    );
    expect(r.status).toBe(0);
    expect(cgroupLine(r.stdout)).toMatch(new RegExp(`/corral-${id}\\.scope/supervisor$`));
    expect(r.stdout).toMatch(new RegExp(`^P=.*/corral-${id}\\.scope$`, 'm'));
  });

  it('records @corral_cgroup_parent on the tmux session', () =>
    withTmux(async (c) => {
      const id = newId();
      await c.run(['new-session', '-d', '-s', 'cg', `sh ${script} ${id} -- sleep 5`]);
      let parent = '';
      for (let i = 0; i < 50 && !parent.endsWith(`/corral-${id}.scope`); i++) {
        await sleep(100);
        parent = (await c.run(['show-options', '-v', '-t', 'cg', '@corral_cgroup_parent']).catch(() => '')).trim();
      }
      expect(parent).toMatch(new RegExp(`/corral-${id}\\.scope$`));
    }));

  it('records @corral_cgroup_parent on every session of a group', () =>
    withTmux(async (c) => {
      const id = newId();
      await c.run(['new-session', '-d', '-s', 'cg', 'sleep 30']);
      const pane = (await c.run(['display-message', '-p', '-t', 'cg', '#{pane_id}'])).trim();
      await c.run(['new-session', '-d', '-s', 'cg-view-1', '-t', 'cg']);
      await c.run(['respawn-pane', '-k', '-t', pane, `sh ${script} ${id} -- sleep 5`]);
      const read = async (s: string) => (await c.run(['show-options', '-qv', '-t', s, '@corral_cgroup_parent']).catch(() => '')).trim();
      for (let i = 0; i < 50 && !(await read('cg')).endsWith(`/corral-${id}.scope`); i++) await sleep(100);
      expect(await read('cg')).toMatch(new RegExp(`/corral-${id}\\.scope$`));
      expect(await read('cg-view-1')).toBe(await read('cg'));
    }));
});
