import type { WorktreeView } from '../model/types';

export interface CleanupInput {
  worktree: WorktreeView | null;
  /** Live managed sessions using the worktree, other than the one being killed. */
  otherLiveSessions: number;
  /** null when the safety check failed (unknown). notOnBase: see UnpushedCount in git/worktrees. */
  safety: { dirty: number; unpushed: number; notOnBase?: string } | null;
}

export const SAFETY_UNKNOWN_WARNING = 'Could not check for uncommitted or unpushed work.';

/**
 * Warning for a prunable worktree, whose directory is already gone. Only the branch can lose work, and
 * only when the user also deletes it, so the wording stays true whichever button is picked.
 */
export function branchWarning(count: { unpushed: number; notOnBase?: string } | null): string | null {
  if (count === null) return 'Could not check for unpushed commits on the branch.';
  if (count.unpushed === 0) return null;
  if (count.notOnBase) return `If the branch is deleted, ${notOnBaseText(count.unpushed, count.notOnBase)}`;
  return `If the branch is deleted, ${count.unpushed} unpushed commit(s) will be lost.`;
}

/**
 * A branch that follows a fork URL (a fork PR from `gh pr checkout`) has no local copy of its upstream, so the
 * count is commits not on the base. Most are usually the contributor's, already on GitHub; say what was measured.
 */
function notOnBaseText(n: number, base: string): string {
  return (
    `${n} commit(s) not on ${base} go with it. ` +
    "The branch follows a fork, so these may be the contributor's commits, which are safe on GitHub."
  );
}

/** Whether to offer worktree removal, and the data-loss warning to show with it. */
export function cleanupOptions(i: CleanupInput): { ask: boolean; warning: string | null } {
  const w = i.worktree;
  if (!w || w.worktree.isMain || w.worktree.prunable || i.otherLiveSessions > 0) return { ask: false, warning: null };
  if (!i.safety) return { ask: true, warning: SAFETY_UNKNOWN_WARNING };
  const parts: string[] = [];
  const fork = i.safety.notOnBase;
  if (i.safety.dirty > 0) parts.push(`${i.safety.dirty} uncommitted change(s)`);
  if (i.safety.unpushed > 0 && !fork) parts.push(`${i.safety.unpushed} unpushed commit(s)`);
  const sentences = parts.length ? [`${parts.join(' and ')} will be lost.`] : [];
  if (i.safety.unpushed > 0 && fork) sentences.push(`If the branch is deleted, ${notOnBaseText(i.safety.unpushed, fork)}`);
  return { ask: true, warning: sentences.length ? sentences.join(' ') : null };
}
