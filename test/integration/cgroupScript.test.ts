import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installScript } from '../../src/state/notifierInstall';
import { withTmux } from '../helpers/tmux';

const script = path.resolve('resources/corral-cgroup.sh');
const testCommand = ['sh', '-c', 'echo ran:$CORRAL_CGROUP_PARENT >> "$LOG"; exit ${RC:-0}'];

const systemctlStub = `#!/bin/sh
case "$2" in
  is-active)
    # Every check is counted in $LOG.polls. STUB_ACTIVE_AFTER=N: inactive for the first N checks, then
    # active. STUB_INACTIVE_AFTER=N: active for the first N checks, then inactive. Else STUB_ACTIVE (3).
    echo x >> "\$LOG.polls"
    polls=\$(wc -l < "\$LOG.polls")
    rc=\${STUB_ACTIVE:-3}
    if [ -n "\$STUB_ACTIVE_AFTER" ]; then
      [ "\$polls" -gt "\$STUB_ACTIVE_AFTER" ] && rc=0 || rc=3
    elif [ -n "\$STUB_INACTIVE_AFTER" ]; then
      [ "\$polls" -gt "\$STUB_INACTIVE_AFTER" ] && rc=3 || rc=0
    fi
    if [ "\$3" != --quiet ]; then [ "\$rc" = 0 ] && echo active || echo inactive; fi
    exit "\$rc" ;;
  # Only the form systemd 230+ accepts; -P needs 246.
  show) [ "\$3 \$4" = "--property=ControlGroup --value" ] && echo /fake/corral-x.scope || exit 1 ;;
esac
`;

const systemdRunStub = `#!/bin/sh
echo "systemd-run $*" >> "$LOG"
[ "$STUB_RUN" = fail ] && { echo "Failed to connect to bus" >&2; exit 1; }
while [ $# -gt 0 ] && [ "$1" != "--" ]; do shift; done
shift
exec "$@"
`;

let dir: string;
let log: string;
let stubBin: string;
let cgRoot: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'corral-cgroup-'));
  log = path.join(dir, 'log');
  stubBin = path.join(dir, 'stub-bin');
  mkdirSync(stubBin);
  writeFileSync(path.join(stubBin, 'systemctl'), systemctlStub, { mode: 0o755 });
  writeFileSync(path.join(stubBin, 'systemd-run'), systemdRunStub, { mode: 0o755 });
  // A fake cgroup root where the stubbed unit's supervisor exists, so joins can proceed.
  cgRoot = path.join(dir, 'cgroot');
  mkdirSync(path.join(cgRoot, 'fake/corral-x.scope/supervisor'), { recursive: true });
  writeFileSync(path.join(cgRoot, 'fake/corral-x.scope/supervisor/cgroup.procs'), '');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function minimalPath(): string {
  const bin = path.join(dir, 'min-bin');
  mkdirSync(bin, { recursive: true });
  for (const tool of ['sh', 'cut', 'cat']) symlinkSync(`/bin/${tool}`, path.join(bin, tool));
  return bin;
}

function run(args: string[], env: Record<string, string> = {}, opts: { stubs?: boolean; cwd?: string } = {}) {
  const PATH = opts.stubs === false ? minimalPath() : `${stubBin}:${process.env.PATH ?? ''}`;
  return spawnSync('sh', [script, ...args], {
    cwd: opts.cwd ?? dir,
    env: { PATH, LOG: log, CORRAL_CGROUP_ROOT: cgRoot, ...env },
    encoding: 'utf8',
  });
}

function logLines(): string[] {
  return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
}
const ranLines = () => logLines().filter((l) => l.startsWith('ran:'));
const runLines = () => logLines().filter((l) => l.startsWith('systemd-run '));

describe('corral-cgroup.sh', () => {
  it('runs the command plainly without systemd-run', () => {
    const r = run(['abc', '--', ...testCommand], {}, { stubs: false });
    expect(r.status).toBe(0);
    expect(ranLines()).toEqual(['ran:']);
  });

  it('falls back when systemd-run fails before starting the command', () => {
    const r = run(['abc', '--', ...testCommand], { STUB_RUN: 'fail', STUB_ACTIVE: '3', CORRAL_CGROUP_PARENT: 'stale' });
    expect(r.status).toBe(0);
    expect(runLines()).toHaveLength(1);
    expect(ranLines()).toEqual(['ran:']);
  });

  it('keeps systemd-run errors off the screen unless debugging', () => {
    const env = { STUB_RUN: 'fail', STUB_ACTIVE: '3' };
    expect(run(['abc', '--', ...testCommand], env).stderr).toBe('');
    expect(run(['abc', '--', ...testCommand], { ...env, CORRAL_CGROUP_DEBUG: '1' }).stderr).toContain('Failed to connect to bus');
  });

  it.each([
    ['created', '3'],
    ['joined', '0'],
  ])('passes the command stderr through when the scope is %s', (_label, active) => {
    const r = run(['abc', '--', 'sh', '-c', 'echo oops >&2'], { STUB_RUN: 'run', STUB_ACTIVE: active });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('oops\n');
  });

  it('propagates exit status and runs once', () => {
    const r = run(['abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '3', RC: '3' });
    expect(r.status).toBe(3);
    expect(ranLines()).toHaveLength(1);
  });

  it('creates the unit when inactive', () => {
    run(['abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '3' });
    const lines = runLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('--unit=corral-abc');
    expect(lines[0]).toContain('Delegate=yes');
    expect(ranLines()).toHaveLength(1);
  });

  it('joins when the unit is active', () => {
    run(['abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '0' });
    const lines = runLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('--unit=');
    expect(lines[0]).not.toContain('Delegate=yes');
    expect(ranLines()).toHaveLength(1);
  });

  it('join-only never creates', () => {
    const r = run(['--join-only', 'abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '3' });
    expect(r.status).toBe(0);
    expect(runLines()).toEqual([]);
    expect(ranLines()).toHaveLength(1);
  });

  const polls = () => (existsSync(`${log}.polls`) ? readFileSync(`${log}.polls`, 'utf8').split('\n').filter(Boolean).length : 0);

  it.each([
    ['--join-only', '--wait'],
    ['--wait', '--join-only'],
  ])('join-only %s %s waits for a scope that appears shortly after', (f1, f2) => {
    const r = run([f1, f2, 'abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE_AFTER: '3' });
    expect(r.status).toBe(0);
    const lines = runLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('--unit=');
    expect(ranLines()).toHaveLength(1);
  });

  it('join-only --wait gives up within about 3 seconds', () => {
    const start = Date.now();
    const r = run(['--join-only', '--wait', 'abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '3', RC: '4' });
    expect(Date.now() - start).toBeLessThan(6000);
    expect(r.status).toBe(4);
    expect(runLines()).toEqual([]);
    expect(ranLines()).toEqual(['ran:']);
    expect(polls()).toBeGreaterThan(10);
  });

  it('join-only without --wait checks once and falls back at once', () => {
    const r = run(['--join-only', 'abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE_AFTER: '1', RC: '4' });
    expect(r.status).toBe(4);
    expect(polls()).toBe(1);
    expect(runLines()).toEqual([]);
    expect(ranLines()).toEqual(['ran:']);
  });

  it('the agent joins an active unit without waiting', () => {
    run(['abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '0' });
    expect(polls()).toBe(2); // the agent's check, then joinable's
    expect(runLines()).toHaveLength(1);
    expect(ranLines()).toHaveLength(1);
  });

  it('the agent creates the unit again when an active unit it could not join ends', () => {
    rmSync(path.join(cgRoot, 'fake'), { recursive: true });
    const r = run(['abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_INACTIVE_AFTER: '4', RC: '5' });
    expect(r.status).toBe(5);
    const lines = runLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('--unit=corral-abc');
    expect(ranLines()).toHaveLength(1);
  });

  it('the agent creates the unit again when moving into an active unit fails', () => {
    // A supervisor that vanishes between the check and the move: the write is refused.
    const procs = path.join(cgRoot, 'fake/corral-x.scope/supervisor/cgroup.procs');
    rmSync(procs);
    mkdirSync(procs);
    const r = run(['abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_INACTIVE_AFTER: '4', RC: '5' });
    expect(r.status).toBe(5);
    const lines = runLines();
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toContain('--unit=');
    expect(lines[1]).toContain('--unit=corral-abc');
    expect(ranLines()).toEqual(['ran:']);
  });

  it('a join-only window runs plainly when moving into the unit fails', () => {
    const procs = path.join(cgRoot, 'fake/corral-x.scope/supervisor/cgroup.procs');
    rmSync(procs);
    mkdirSync(procs);
    const r = run(['--join-only', 'abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '0', RC: '4' });
    expect(r.status).toBe(4);
    expect(runLines()).toHaveLength(1);
    expect(ranLines()).toEqual(['ran:']);
  });

  it('the agent falls back after about 3 seconds when an active unit stays unjoinable', () => {
    rmSync(path.join(cgRoot, 'fake'), { recursive: true });
    const start = Date.now();
    const r = run(['abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '0' });
    expect(Date.now() - start).toBeLessThan(6000);
    expect(r.status).toBe(0);
    expect(runLines()).toEqual([]);
    expect(ranLines()).toEqual(['ran:']);
  });

  it.each([
    ['with the stubs', true],
    ['without the stubs', false],
  ])('exits 127 without a command %s', (_label, stubs) => {
    const r = run(['abc', '--'], { STUB_RUN: 'run', STUB_ACTIVE: '3' }, { stubs });
    expect(r.status).toBe(127);
    expect(runLines()).toEqual([]);
  });

  it('rejects an unsafe id', () => {
    run(['a/b', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '3' });
    expect(runLines()).toEqual([]);
    expect(ranLines()).toHaveLength(1);
  });

  it.each([
    ['with the stubs', true],
    ['without the stubs', false],
  ])('passes arguments through unchanged %s', (_label, stubs) => {
    const args = ['sh', '-c', `printf '%s\\n' "$@" > out`, 'x', 'a b', '{"k":"v w"}', "it's"];
    const r = run(['abc', '--', ...args], { STUB_RUN: 'run', STUB_ACTIVE: '3' }, { stubs });
    expect(r.status).toBe(0);
    expect(readFileSync(path.join(dir, 'out'), 'utf8')).toBe('a b\n{"k":"v w"}\nit\'s\n');
  });
});

describe('corral-cgroup.sh in a tmux pane', () => {
  // The pane must report the command, not the wrapper: tmux reads the terminal's foreground process group.
  it.each([
    ['wrapped', true],
    ['plain', false],
  ])('pane_current_command is the command when %s', (_label, stubs) =>
    withTmux(async (c) => {
      const PATH = stubs ? `${stubBin}:${process.env.PATH ?? ''}` : minimalPath();
      const env = { PATH, LOG: log, CORRAL_CGROUP_ROOT: path.join(dir, 'no-such-cgroup-root'), STUB_RUN: 'run', STUB_ACTIVE: '3' };
      const assignments = Object.entries(env).map(([k, v]) => `${k}='${v}'`);
      const sleepCmd = stubs ? 'sleep' : '/bin/sleep';
      await c.run(['new-session', '-d', '-s', 'cg', `env ${assignments.join(' ')} sh ${script} abc -- ${sleepCmd} 30`]);
      let current = '';
      for (let i = 0; i < 50 && current !== 'sleep'; i++) {
        await new Promise((r) => setTimeout(r, 100));
        current = (await c.run(['display-message', '-p', '-t', 'cg', '#{pane_current_command}'])).trim();
      }
      expect(current).toBe('sleep');
    }),
  );

  /** Env assignments for a pane command: stubbed systemd, a cgroup root that doesn't exist. */
  const paneEnv = (extra: Record<string, string> = {}) =>
    Object.entries({
      PATH: `${stubBin}:${process.env.PATH ?? ''}`, LOG: log, CORRAL_CGROUP_ROOT: path.join(dir, 'no-such-cgroup-root'),
      STUB_RUN: 'run', STUB_ACTIVE: '3', ...extra,
    }).map(([k, v]) => `${k}='${v}'`).join(' ');

  async function waitFor(check: () => Promise<boolean>): Promise<boolean> {
    for (let i = 0; i < 50; i++) {
      if (await check()) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  }

  it('Ctrl-Z neither stops nor reruns the command', () =>
    withTmux(async (c) => {
      const job = path.join(dir, 'job.sh');
      writeFileSync(job, `echo start >> '${log}'\nexec sleep 30\n`);
      await c.run(['new-session', '-d', '-s', 'cg', `env ${paneEnv()} sh ${script} abc -- sh ${job}`]);
      const current = async () => (await c.run(['display-message', '-p', '-t', 'cg', '#{pane_current_command}'])).trim();
      expect(await waitFor(async () => (await current()) === 'sleep')).toBe(true);
      await c.run(['send-keys', '-t', 'cg', 'C-z']);
      await new Promise((r) => setTimeout(r, 1000));
      expect(logLines().filter((l) => l === 'start')).toEqual(['start']);
      expect(await current()).toBe('sleep');
      // Nothing on the pane's terminal is left stopped.
      const tty = (await c.run(['display-message', '-p', '-t', 'cg', '#{pane_tty}'])).trim().replace(/^\/dev\//, '');
      const ps = spawnSync('ps', ['-t', tty, '-o', 'stat=,comm='], { encoding: 'utf8' }).stdout;
      expect(ps).toMatch(/sleep/);
      expect(ps.split('\n').filter((l) => l.trim().startsWith('T'))).toEqual([]);
    }));

  it.each([
    ['the agent clears', [] as string[], null],
    ['a join-only window keeps', ['--join-only'], '/old/corral-abc.scope'],
  ])('falling back plainly, %s @corral_cgroup_parent', (_label, flags, expected) =>
    withTmux(async (c) => {
      await c.run(['new-session', '-d', '-s', 'cg', 'sleep 30']);
      await c.setOption({ scope: 'session', target: 'cg', name: '@corral_cgroup_parent', value: '/old/corral-abc.scope' });
      const job = path.join(dir, 'job.sh');
      writeFileSync(job, `echo ran >> '${log}'\nexec sleep 30\n`);
      await c.run(['new-window', '-t', 'cg', `env ${paneEnv({ STUB_RUN: 'fail' })} sh ${script} ${flags.join(' ')} abc -- sh ${job}`]);
      expect(await waitFor(async () => logLines().includes('ran'))).toBe(true);
      expect(await c.getOption('session', 'cg', '@corral_cgroup_parent')).toBe(expected);
    }));

  it('the agent clears @corral_cgroup_parent on every session of a group', () =>
    withTmux(async (c) => {
      await c.run(['new-session', '-d', '-s', 'cg', 'sleep 30']);
      const pane = (await c.run(['display-message', '-p', '-t', 'cg', '#{pane_id}'])).trim();
      // A -view-N session made later: '-t <pane>' would pick it over the original.
      await c.run(['new-session', '-d', '-s', 'cg-view-1', '-t', 'cg']);
      for (const s of ['cg', 'cg-view-1']) {
        await c.setOption({ scope: 'session', target: s, name: '@corral_cgroup_parent', value: '/old/corral-abc.scope' });
      }
      const job = path.join(dir, 'job.sh');
      writeFileSync(job, `echo ran >> '${log}'\nexec sleep 30\n`);
      await c.run(['respawn-pane', '-k', '-t', pane, `env ${paneEnv({ STUB_RUN: 'fail' })} sh ${script} abc -- sh ${job}`]);
      expect(await waitFor(async () => logLines().includes('ran'))).toBe(true);
      expect(await c.getOption('session', 'cg', '@corral_cgroup_parent')).toBeNull();
      expect(await c.getOption('session', 'cg-view-1', '@corral_cgroup_parent')).toBeNull();
    }));
});

describe('installScript', () => {
  it('installScript copies with mode 755', async () => {
    const state = path.join(dir, 'state');
    const target = await installScript(script, state, 'corral-cgroup.sh');
    expect(target).toBe(path.join(state, 'bin', 'corral-cgroup.sh'));
    expect(statSync(target).mode & 0o777).toBe(0o755);
    expect(readFileSync(target, 'utf8')).toBe(readFileSync(script, 'utf8'));
  });
});
