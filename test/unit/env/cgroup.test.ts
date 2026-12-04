import { describe, expect, it, vi } from 'vitest';
import { probeCgroupDelegation, type ProbeRun } from '../../../src/env/cgroup';

const res = (o: Partial<Awaited<ReturnType<ProbeRun>>>): ProbeRun =>
  vi.fn(async () => ({ code: 0, stdout: '', stderr: '', ...o }));

describe('probeCgroupDelegation', () => {
  it('rejects non-Linux without running anything', async () => {
    const run = res({});
    expect(await probeCgroupDelegation({ platform: 'darwin', run })).toEqual({ ok: false, reason: 'not Linux' });
    expect(run).not.toHaveBeenCalled();
  });

  it('reports a missing systemd-run', async () => {
    const run = res({ code: null, missing: true });
    expect(await probeCgroupDelegation({ platform: 'linux', run })).toEqual({ ok: false, reason: 'systemd-run not found' });
  });

  it('reports the first stderr line when the probe fails', async () => {
    const run = res({ code: 1, stderr: 'Failed to connect to bus: No medium found\nmore\n' });
    expect(await probeCgroupDelegation({ platform: 'linux', run })).toEqual({
      ok: false,
      reason: 'systemd-run --user failed: Failed to connect to bus: No medium found',
    });
  });

  it('requires the memory controller', async () => {
    const run = res({ stdout: 'cpu pids\n' });
    expect(await probeCgroupDelegation({ platform: 'linux', run })).toEqual({ ok: false, reason: 'memory controller not delegated' });
  });

  it("requires a writable scope cgroup", async () => {
    const run = res({ stdout: 'memory pids\n' });
    expect(await probeCgroupDelegation({ platform: 'linux', run })).toEqual({
      ok: false,
      reason: "scope's cgroup not writable (delegation refused)",
    });
  });

  it('passes when memory is delegated and the scope cgroup is writable', async () => {
    const run = res({ stdout: 'memory pids\ncorral-delegated\n' });
    expect(await probeCgroupDelegation({ platform: 'linux', run })).toEqual({ ok: true });
    const [cmd, args] = (run as ReturnType<typeof vi.fn>).mock.calls[0] as [string, string[]];
    expect(cmd).toBe('systemd-run');
    expect(args.slice(0, 9)).toEqual(['--user', '--scope', '--quiet', '--collect', '-p', 'Delegate=yes', '--', 'sh', '-c']);
  });
});
