import type { WorktreeView } from '../model/types';

export interface CleanupInput {
  worktree: WorktreeView | null;
  /** Live managed sessions using the worktree, other than the one being killed. */
  otherLiveSessions: number;
  /** null when the safety check failed (unknown). */
  safety: { dirty: number; unpushed: number } | null;
}

export const SAFETY_UNKNOWN_WARNING = 'Could not check for uncommitted or unpushed work.';

/**
 * Warning for a prunable worktree, whose directory is already gone. Only the branch can lose work, and
 * only when the user also deletes it, so the wording stays true whichever button is picked.
 */
export function branchWarning(unpushed: number | null): string | null {
  if (unpushed === null) return 'Could not check for unpushed commits on the branch.';
  if (unpushed === 0) return null;
  return `If the branch is deleted, ${unpushed} unpushed commit(s) will be lost.`;
}

/** Whether to offer worktree removal, and the data-loss warning to show with it. */
export function cleanupOptions(i: CleanupInput): { ask: boolean; warning: string | null } {
  const w = i.worktree;
  if (!w || w.worktree.isMain || w.worktree.prunable || i.otherLiveSessions > 0) return { ask: false, warning: null };
  if (!i.safety) return { ask: true, warning: SAFETY_UNKNOWN_WARNING };
  const parts: string[] = [];
  if (i.safety.dirty > 0) parts.push(`${i.safety.dirty} uncommitted change(s)`);
  if (i.safety.unpushed > 0) parts.push(`${i.safety.unpushed} unpushed commit(s)`);
  return { ask: true, warning: parts.length ? `${parts.join(' and ')} will be lost.` : null };
}
