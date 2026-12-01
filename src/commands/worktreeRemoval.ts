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
  /** Registry ids to drop once the worktree is gone. Removing an entry is idempotent, so repeats are harmless. */
  registryIds: string[];
}

export interface RemovalResult {
  /** Set when the branch step failed. The worktree and registry entries are already gone. */
  branchError?: unknown;
}

/**
 * Removes the worktree first; if that throws, nothing else has changed. Then deletes
 * the branch if requested, returning a failure rather than throwing it, so the caller
 * can still finish killing the session. Then drops every registry and status entry.
 */
export async function runWorktreeRemoval(deps: RemovalDeps, plan: RemovalPlan): Promise<RemovalResult> {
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

  return branchError === undefined ? {} : { branchError };
}
