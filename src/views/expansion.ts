import type { AppModel, WorktreeView } from '../model/types';
import type { WorktreesNode } from '../model/worktreesTree';

/**
 * Which worktrees come back into view when node n expands. VS Code keeps children expanded under a collapsed
 * container, so expanding a repo or the Orphaned group shows again every worktree that was left expanded
 * inside it (skipping orphans whose group is still collapsed). Membership comes from the current model.
 */
export function shownOnExpand(
  n: WorktreesNode,
  m: AppModel,
  expanded: ReadonlySet<string>,
  expandedGroups: ReadonlySet<string>,
): WorktreeView[] {
  switch (n.kind) {
    case 'worktree':
      return [n.w];
    case 'orphanGroup': {
      const r = m.repos.find((x) => x.root === n.repo);
      return (r?.worktrees ?? []).filter((w) => w.state === 'orphaned' && expanded.has(w.worktree.path));
    }
    case 'repo': {
      const r = m.repos.find((x) => x.root === n.r.root);
      return (r?.worktrees ?? []).filter(
        (w) => expanded.has(w.worktree.path) && (w.state !== 'orphaned' || expandedGroups.has(n.r.root)),
      );
    }
    default:
      return [];
  }
}
