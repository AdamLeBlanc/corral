import type { SessionView } from '../model/types';

/** Directory for a new shell in a session: the worktree for managed sessions, else the session's path. */
export function resolveCwdForNewShell(s: SessionView): string {
  return s.session.tags?.worktree ?? s.session.path;
}
