import { describe, expect, it, vi } from 'vitest';
import { runWorktreeRemoval, type RemovalDeps, type RemovalPlan } from '../../../src/commands/worktreeRemoval';

function fakeDeps(over: Partial<RemovalDeps> = {}): RemovalDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    removeWorktree: vi.fn(async () => {
      calls.push('worktree');
    }),
    deleteBranch: vi.fn(async (_repo: string, branch: string) => {
      calls.push(`branch:${branch}`);
    }),
    removeRegistry: vi.fn(async (id: string) => {
      calls.push(`registry:${id}`);
    }),
    removeStatus: vi.fn(async (id: string) => {
      calls.push(`status:${id}`);
    }),
    ...over,
  };
}

const plan: RemovalPlan = {
  repo: '/r',
  path: '/r.worktrees/feat-x',
  force: false,
  deleteBranch: 'feat/x',
  registryIds: ['a', 'b'],
};

describe('runWorktreeRemoval', () => {
  it('removes the worktree, then the branch, then the registry and status entries', async () => {
    const d = fakeDeps();
    await runWorktreeRemoval(d, plan);
    expect(d.calls).toEqual(['worktree', 'branch:feat/x', 'registry:a', 'status:a', 'registry:b', 'status:b']);
  });

  it('leaves the registry and branch untouched when the worktree removal fails', async () => {
    const d = fakeDeps({
      removeWorktree: vi.fn(async () => {
        throw new Error('dirty');
      }),
    });
    await expect(runWorktreeRemoval(d, plan)).rejects.toThrow('dirty');
    expect(d.deleteBranch).not.toHaveBeenCalled();
    expect(d.removeRegistry).not.toHaveBeenCalled();
    expect(d.removeStatus).not.toHaveBeenCalled();
  });

  it('still drops registry and status entries when the branch deletion fails, and returns the branch error', async () => {
    const failure = new Error('branch not found');
    const d = fakeDeps({
      deleteBranch: vi.fn(async () => {
        throw failure;
      }),
    });
    const result = await runWorktreeRemoval(d, plan);
    expect(result.branchError).toBe(failure);
    expect(d.calls).toEqual(['worktree', 'registry:a', 'status:a', 'registry:b', 'status:b']);
  });

  it('skips the branch step when no branch is requested', async () => {
    const d = fakeDeps();
    await runWorktreeRemoval(d, { ...plan, deleteBranch: undefined });
    expect(d.deleteBranch).not.toHaveBeenCalled();
  });
});
