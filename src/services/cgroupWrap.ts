/**
 * Pure argv builders for starting commands inside a session's delegated cgroup via the
 * `corral-cgroup.sh` helper. With no script (delegation unavailable) argv passes through unchanged.
 */
export interface CgroupWrapOptions {
  /** Only join the session's scope, never create it (windows and splits). */
  joinOnly?: boolean;
  /** Let the join wait up to about 3s for the scope (the setup window opens right after the agent). */
  wait?: boolean;
}

/** The helper runs through /bin/sh, so its file mode (or a noexec state dir) doesn't matter. */
export function wrapInCgroup(script: string | undefined, corralId: string, argv: string[], o: CgroupWrapOptions = {}): string[] {
  if (!script) return argv;
  return ['/bin/sh', script, ...(o.joinOnly ? ['--join-only'] : []), ...(o.wait ? ['--wait'] : []), corralId, '--', ...argv];
}

/**
 * Command for a new interactive shell window that joins the session's cgroup, or undefined to keep tmux's
 * default shell. Only sessions whose agent recorded a scope (`@corral_cgroup_parent`) are wrapped.
 */
export function newShellCommand(
  script: string | undefined, corralId: string | undefined, cgroupParent: string | null | undefined, shell: string,
): string[] | undefined {
  if (!script || !corralId || !cgroupParent) return undefined;
  return wrapInCgroup(script, corralId, [shell, '-l'], { joinOnly: true });
}
