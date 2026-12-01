import type { TmuxPane, TmuxSession } from '../tmux/types';

/** Path-segment-safe prefix check: /a/b is inside /a, /ab is not. */
export function isInside(child: string, parent: string): boolean {
  if (!child || !parent) return false;
  const p = parent.length > 1 && parent.endsWith('/') ? parent.slice(0, -1) : parent;
  return child === p || child.startsWith(p === '/' ? '/' : `${p}/`);
}

/** roots = open repo roots plus all their worktree paths. */
export function isRelated(s: TmuxSession, panes: TmuxPane[], roots: string[]): boolean {
  const inRoots = (path: string) => roots.some((r) => isInside(path, r));
  return (
    (s.tags !== null && inRoots(s.tags.repo)) ||
    inRoots(s.path) ||
    panes.some((p) => inRoots(p.currentPath))
  );
}
