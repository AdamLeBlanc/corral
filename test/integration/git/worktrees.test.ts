import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addWorktree,
  branchDirName,
  currentBranch,
  defaultBranch,
  defaultWorktreePath,
  fetchRemotes,
  listBranches,
  listRemoteBranches,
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

/** A source repo with main and feat/x/y, a bare clone of it, and a working clone of the bare remote. */
async function makeRemoteAndClone(): Promise<{ bare: string; clone: string }> {
  const src = await makeRepo();
  await git(src, 'branch', 'feat/x/y');
  await git(src, 'branch', 'feat/gone');
  const root = dirname(src);
  const bare = join(root, 'remote.git');
  await git(root, 'clone', '-q', '--bare', src, bare);
  const clone = join(root, 'clone dir');
  await git(root, 'clone', '-q', bare, clone);
  await git(clone, 'config', 'user.email', 'test@example.com');
  await git(clone, 'config', 'user.name', 'Test');
  return { bare, clone };
}

describe('remote branches', () => {
  it('lists remote branches, skipping HEAD, keeping slashes', async () => {
    const { clone } = await makeRemoteAndClone();
    const refs = await listRemoteBranches(clone);
    expect(refs).toContainEqual({ remote: 'origin', branch: 'feat/x/y' });
    expect(refs).toContainEqual({ remote: 'origin', branch: 'main' });
    expect(refs.some((r) => r.branch === 'HEAD')).toBe(false);
  });

  it('fetchRemotes rejects quickly when the remote is missing', async () => {
    const { clone } = await makeRemoteAndClone();
    await git(clone, 'remote', 'add', 'broken', join(dirname(clone), 'does-not-exist.git'));
    await expect(fetchRemotes(clone, 5000)).rejects.toThrow();
  });

  it('fetchRemotes with no remotes resolves', async () => {
    const repo = await makeRepo();
    await expect(fetchRemotes(repo)).resolves.toBeUndefined();
  });

  it('fetchRemotes --prune removes a remote-tracking branch deleted upstream and keeps local branches', async () => {
    const { bare, clone } = await makeRemoteAndClone();
    await git(clone, 'branch', 'local-only');
    expect(await git(clone, 'for-each-ref', 'refs/remotes')).toContain('refs/remotes/origin/feat/gone');
    await git(bare, 'branch', '-D', 'feat/gone');
    await fetchRemotes(clone);
    expect(await git(clone, 'for-each-ref', 'refs/remotes')).not.toContain('origin/feat/gone');
    expect(await listBranches(clone)).toContain('local-only');
    expect(await listBranches(clone)).toContain('main');
  });

  it('addWorktree with track sets the upstream even with branch.autoSetupMerge=false', async () => {
    const { clone } = await makeRemoteAndClone();
    await git(clone, 'config', 'branch.autoSetupMerge', 'false');
    const wt = defaultWorktreePath(clone, 'feat/x/y');
    await addWorktree(clone, {
      path: wt,
      branch: 'feat/x/y',
      base: 'main',
      track: 'origin/feat/x/y',
      existingBranch: false,
    });
    expect(await listBranches(clone)).toContain('feat/x/y');
    expect(await currentBranch(wt)).toBe('feat/x/y');
    expect((await git(clone, 'rev-parse', '--abbrev-ref', 'feat/x/y@{u}')).trim()).toBe('origin/feat/x/y');
  });

  it('listRemoteBranches follows git remote order when one remote name prefixes another', async () => {
    const { bare, clone } = await makeRemoteAndClone();
    const bare2 = join(dirname(clone), 'remote2.git');
    await git(dirname(clone), 'clone', '-q', '--bare', bare, bare2);
    await git(clone, 'remote', 'add', 'origin-x', bare2);
    await git(clone, 'fetch', '-q', '--all');
    const refs = (await listRemoteBranches(clone)).filter((r) => r.branch === 'feat/x/y');
    expect(refs.map((r) => r.remote)).toEqual(['origin', 'origin-x']);
  });
});
