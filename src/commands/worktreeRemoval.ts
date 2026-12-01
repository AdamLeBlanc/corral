export interface RemovalDeps {
  removeWorktree(repo: string, path: string, o: { force: boolean }): Promise<void>;
  deleteBranch(repo: string, branch: string): Promise<void>;
  removeRegistry(id: string): Promise<void>;
  removeStatus(id: string): Promise<void>;
}

export interface RemovalPlan {
  repo: string;
  path: string;
  force: boolean;
  /** Branch to delete after the worktree is gone; undefined keeps the branch. */
  deleteBranch?: string;
  /** Registry ids to drop once the worktree is gone (deduplicated by the caller). */
  registryIds: string[];
}

/**
 * Removes the worktree first; if that throws, nothing else has changed. Then deletes
 * the branch if requested, remembering a failure. Then drops every registry and status
 * entry, so a failed branch step cannot orphan them. Rethrows the branch failure last.
 */
export async function runWorktreeRemoval(deps: RemovalDeps, plan: RemovalPlan): Promise<void> {
  await deps.removeWorktree(plan.repo, plan.path, { force: plan.force });

  let branchError: unknown;
  if (plan.deleteBranch) {
    try {
      await deps.deleteBranch(plan.repo, plan.deleteBranch);
    } catch (e) {
      branchError = e;
    }
  }

  for (const id of plan.registryIds) {
    await deps.removeRegistry(id);
    await deps.removeStatus(id);
  }

  if (branchError !== undefined) throw branchError;
}
