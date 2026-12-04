import { execFile } from 'node:child_process';

export type CgroupProbe = { ok: true } | { ok: false; reason: string };

export type ProbeRun = (
  cmd: string,
  args: string[],
) => Promise<{ code: number | null; stdout: string; stderr: string; missing?: boolean }>;

const defaultRun: ProbeRun = (cmd, args) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: 5000, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (!err) return resolve({ code: 0, stdout, stderr });
      const e = err as NodeJS.ErrnoException & { code?: number | string };
      resolve({
        code: typeof e.code === 'number' ? e.code : null,
        stdout: stdout ?? '',
        stderr: stderr || e.message,
        missing: e.code === 'ENOENT',
      });
    });
  });

/**
 * Prints the controllers available to the cgroup that systemd-run created for the scope, then whether the
 * wrapper's create steps work in it: make 'supervisor', move into it, enable memory for children. Some hosts
 * (systemd 259 on GitHub's ubuntu-26.04 runners) create and delegate the scope but refuse the move with EIO,
 * so every launch would fall back.
 */
const INNER =
  'cg=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup); cat "$cg/cgroup.controllers"; ' +
  '{ mkdir "$cg/supervisor" && echo $$ > "$cg/supervisor/cgroup.procs" && ' +
  'echo +memory > "$cg/cgroup.subtree_control"; } 2>/dev/null && echo corral-delegated';

/** Checks once whether a user systemd scope with a delegated, memory-capable cgroup can be created. */
export async function probeCgroupDelegation(
  o: { platform?: NodeJS.Platform; run?: ProbeRun } = {},
): Promise<CgroupProbe> {
  if ((o.platform ?? process.platform) !== 'linux') return { ok: false, reason: 'not Linux' };
  const r = await (o.run ?? defaultRun)('systemd-run', [
    '--user', '--scope', '--quiet', '--collect', '-p', 'Delegate=yes', '--', 'sh', '-c', INNER,
  ]);
  if (r.missing) return { ok: false, reason: 'systemd-run not found' };
  if (r.code !== 0) {
    const line = r.stderr.split('\n')[0].trim();
    return { ok: false, reason: `systemd-run --user failed: ${line || `exit ${r.code}`}` };
  }
  if (!/\bmemory\b/.test(r.stdout)) return { ok: false, reason: 'memory controller not delegated' };
  if (!/^corral-delegated$/m.test(r.stdout)) return { ok: false, reason: 'delegated scope refused the move into supervisor' };
  return { ok: true };
}
