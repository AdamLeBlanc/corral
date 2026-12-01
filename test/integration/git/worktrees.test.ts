import { rm } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addWorktree,
  branchDirName,
  currentBranch,
  defaultBranch,
  defaultWorktreePath,
  listBranches,
  listWorktrees,
  removeWorktree,
  repoRootOf,
  worktreeSafety,
} from '../../../src/git/worktrees';
import { changedFiles, listTrackedAndUntracked } from '../../../src/git/changes';
import { cleanupRepos, git, makeRepo, writeIn } from '../../helpers/git';

afterEach(cleanupRepos);

describe('worktrees', () => {
  it('computes default paths', () => {
    expect(branchDirName('feat/x/y')).toBe('feat-x-y');
    expect(defaultWorktreePath('/w/repo dir', 'feat/x')).toBe('/w/repo dir.worktrees/feat-x');
    expect(defaultWorktreePath('/w/repo', 'feat/x', '/roots')).toBe('/roots/repo/feat-x');
  });

  it('adds, inspects and removes a worktree', async () => {
    const repo = await makeRepo();
    const wt = defaultWorktreePath(repo, 'feat/x');
    await addWorktree(repo, { path: wt, branch: 'feat/x', base: 'main', existingBranch: false });

    const list = await listWorktrees(repo);
    expect(list).toHaveLength(2);
    expect(list[0].isMain).toBe(true);
    expect(list[1].branch).toBe('feat/x');
    expect(list[1].path.endsWith('.worktrees/feat-x')).toBe(true);
    expect(list[1].prunable).toBe(false);
    expect(await repoRootOf(wt)).toBe(repo);
    expect(await repoRootOf('/')).toBeNull();
    expect(await defaultBranch(repo)).toBe('main');
    expect(await currentBranch(wt)).toBe('feat/x');

    await writeIn(wt, 'new.txt', 'hi\n');
    expect((await worktreeSafety(wt, 'main')).dirty).toBeGreaterThanOrEqual(1);
    await git(wt, 'add', '.');
    await git(wt, 'commit', '-q', '-m', 'add');
    expect(await worktreeSafety(wt, 'main')).toEqual({ dirty: 0, unpushed: 1 });

    await removeWorktree(repo, wt, { force: true, deleteBranch: 'feat/x' });
    expect(await listWorktrees(repo)).toHaveLength(1);
    expect(await listBranches(repo)).not.toContain('feat/x');
  });

  it('handles a worktree whose directory was deleted', async () => {
    const repo = await makeRepo();
    const wt = defaultWorktreePath(repo, 'gone');
    await addWorktree(repo, { path: wt, branch: 'gone', base: 'main', existingBranch: false });
    await rm(wt, { recursive: true });
    expect(await changedFiles(wt, { mode: 'branch', base: 'main' })).toEqual({ files: [], leftRef: 'HEAD' });
    expect(await listTrackedAndUntracked(wt)).toEqual([]);
    expect(await worktreeSafety(wt, 'main')).toEqual({ dirty: 0, unpushed: 0 });
    expect((await listWorktrees(repo))[1].prunable).toBe(true);
    await removeWorktree(repo, wt, { force: true, deleteBranch: 'gone' });
    expect(await listWorktrees(repo)).toHaveLength(1);
  });

  it('deletes an unmerged branch whose commits are only on the base remote', async () => {
    const repo = await makeRepo();
    // origin/main points at the initial commit; the branch adds a commit that
    // origin/main then takes, while local main is moved back so `branch -d` refuses.
    const base = (await git(repo, 'rev-parse', 'HEAD')).trim();
    await git(repo, 'update-ref', 'refs/remotes/origin/main', base);
    const wt = defaultWorktreePath(repo, 'feat/y');
    await addWorktree(repo, { path: wt, branch: 'feat/y', base: 'main', existingBranch: false });
    await writeIn(wt, 'a.txt', 'a\n');
    await git(wt, 'add', '.');
    await git(wt, 'commit', '-q', '-m', 'work');
    const tip = (await git(wt, 'rev-parse', 'HEAD')).trim();
    await git(repo, 'update-ref', 'refs/remotes/origin/main', tip);
    await git(repo, 'update-ref', 'refs/heads/main', base);
    await removeWorktree(repo, wt, { force: false, deleteBranch: 'feat/y' });
    expect(await listBranches(repo)).not.toContain('feat/y');
  });

  it('prunes a prunable worktree and deletes its branch without force', async () => {
    const repo = await makeRepo();
    const wt = defaultWorktreePath(repo, 'gone');
    await addWorktree(repo, { path: wt, branch: 'gone', base: 'main', existingBranch: false });
    await rm(wt, { recursive: true });
    await removeWorktree(repo, wt, { force: false, deleteBranch: 'gone' });
    expect(await listWorktrees(repo)).toHaveLength(1);
    expect(await listBranches(repo)).not.toContain('gone');
  });

  it('attaches an existing branch', async () => {
    const repo = await makeRepo();
    await git(repo, 'branch', 'old');
    const wt = defaultWorktreePath(repo, 'old');
    await addWorktree(repo, { path: wt, branch: 'old', existingBranch: true });
    expect((await listWorktrees(repo))[1].branch).toBe('old');
  });

  it('defaultBranch uses origin/HEAD, then master, then the main worktree HEAD', async () => {
    const repo = await makeRepo();
    await git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    await git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    expect(await defaultBranch(repo)).toBe('origin/main');

    const repo2 = await makeRepo();
    await git(repo2, 'branch', '-m', 'main', 'master');
    expect(await defaultBranch(repo2)).toBe('master');
  });

  it('defaultBranch resolves the main worktree HEAD when called from a linked worktree', async () => {
    const repo = await makeRepo();
    await git(repo, 'branch', '-m', 'main', 'trunk');
    const wt = defaultWorktreePath(repo, 'feat/z');
    await addWorktree(repo, { path: wt, branch: 'feat/z', base: 'trunk', existingBranch: false });
    await writeIn(wt, 'z.txt', 'z\n');
    await git(wt, 'add', '.');
    await git(wt, 'commit', '-q', '-m', 'z');
    const base = await defaultBranch(wt);
    expect(base).toBe('trunk');
    expect((await worktreeSafety(wt, base)).unpushed).toBe(1);
  });

  it('worktreeSafety rejects when the base cannot be resolved', async () => {
    const repo = await makeRepo();
    await expect(worktreeSafety(repo, 'no-such-ref')).rejects.toThrow();
  });
});
