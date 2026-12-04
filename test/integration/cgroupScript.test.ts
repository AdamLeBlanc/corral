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
    # STUB_ACTIVE_AFTER=N: inactive for the first N checks, then active (counted in a state file).
    if [ -n "\$STUB_ACTIVE_AFTER" ]; then
      echo x >> "\$LOG.polls"
      [ "\$(wc -l < "\$LOG.polls")" -gt "\$STUB_ACTIVE_AFTER" ] && exit 0 || exit 3
    fi
    exit "\${STUB_ACTIVE:-3}" ;;
  show) echo /fake/corral-x.scope ;;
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

  it('join-only waits for a scope that appears shortly after', () => {
    const r = run(['--join-only', 'abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE_AFTER: '3' });
    expect(r.status).toBe(0);
    const lines = runLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('--unit=');
    expect(ranLines()).toHaveLength(1);
  });

  it('join-only gives up within about 3 seconds', () => {
    const start = Date.now();
    const r = run(['--join-only', 'abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '3', RC: '4' });
    expect(Date.now() - start).toBeLessThan(6000);
    expect(r.status).toBe(4);
    expect(runLines()).toEqual([]);
    expect(ranLines()).toEqual(['ran:']);
  });

  it('a join waits for supervisor and falls back if it never appears', () => {
    rmSync(path.join(cgRoot, 'fake'), { recursive: true });
    const r = run(['abc', '--', ...testCommand], { STUB_RUN: 'run', STUB_ACTIVE: '0' });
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
