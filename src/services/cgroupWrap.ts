/**
 * Pure argv builders for starting commands inside a session's delegated cgroup via the
 * `corral-cgroup.sh` helper. With no script (delegation unavailable) argv passes through unchanged.
 */
export function wrapInCgroup(script: string | undefined, corralId: string, argv: string[], joinOnly: boolean): string[] {
  if (!script) return argv;
  return [script, ...(joinOnly ? ['--join-only'] : []), corralId, '--', ...argv];
}

/** Command for a new interactive shell window that joins the session's cgroup, or undefined to keep tmux's default shell. */
export function newShellCommand(script: string | undefined, corralId: string | undefined, shell: string): string[] | undefined {
  if (!script || !corralId) return undefined;
  return wrapInCgroup(script, corralId, [shell, '-l'], true);
}
