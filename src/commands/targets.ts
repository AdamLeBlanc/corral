import type { SessionView, WindowView } from '../model/types';

/** Directory for a new shell in a session: the worktree for managed sessions, else the session's path. */
export function resolveCwdForNewShell(s: SessionView): string {
  return s.session.tags?.worktree ?? s.session.path;
}

export function windowHasAgent(s: SessionView, w: WindowView): boolean {
  return w.panes.some((p) => p.isAgent || p.id === s.agentPaneId);
}

export const canPin = (s: SessionView): boolean => !s.managed && !s.pinned;
export const canUnpin = (s: SessionView): boolean => s.pinned;
export const canAdopt = (s: SessionView): boolean => !s.managed;

/** Pane to mark as the agent when adopting: the active pane of the lowest-index window, else its first pane. */
export function adoptAgentPaneId(s: SessionView): string | null {
  if (s.windows.length === 0) return null;
  const first = s.windows.reduce((a, b) => (b.index < a.index ? b : a));
  return (first.panes.find((p) => p.active) ?? first.panes[0])?.id ?? null;
}
