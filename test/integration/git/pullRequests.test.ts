import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addWorktree, branchSafety, branchUpstreams, currentBranch, defaultWorktreePath, listBranches, listRemoteUrls, listWorktrees,
  worktreeSafety,
} from '../../../src/git/worktrees';
import { checkoutPrWorktree, type GhRunner } from '../../../src/github/prs';
import { cleanupRepos, git, makeRepo, writeIn } from '../../helpers/git';

afterEach(cleanupRepos);

/** The upstream source repo, a bare "GitHub" copy of it, and a maintainer's clone of the bare repo. */
async function setup(): Promise<{ src: string; bare: string; clone: string }> {
  const src = await makeRepo();
  const root = dirname(src);
  const bare = join(root, 'remote.git');
  await git(root, 'clone', '-q', '--bare', src, bare);
  const clone = join(root, 'clone dir');
  await git(root, 'clone', '-q', bare, clone);
  await git(clone, 'config', 'user.email', 'test@example.com');
  await git(clone, 'config', 'user.name', 'Test');
  return { src, bare, clone };
}

async function commit(cwd: string, file: string): Promise<void> {
  await writeIn(cwd, file, `${file}\n`);
  await git(cwd, 'add', '.');
  await git(cwd, 'commit', '-q', '-m', file);
}

/**
 * What `gh pr checkout` does for a fork PR that allows maintainer edits: fetch refs/pull/<n>/head into the head
 * branch, check it out, and point the branch's pull and push at the fork's URL (no remote, no tracking ref).
 */
async function ghForkCheckout(wt: string, forkUrl: string, n: number, branch: string): Promise<void> {
  await git(wt, 'fetch', '-q', 'origin', `refs/pull/${n}/head:${branch}`);
  await git(wt, 'checkout', '-q', branch);
  await git(wt, 'config', `branch.${branch}.remote`, forkUrl);
  await git(wt, 'config', `branch.${branch}.pushRemote`, forkUrl);
  await git(wt, 'config', `branch.${branch}.merge`, `refs/heads/${branch}`);
}

describe('PR checkout in a detached worktree', () => {
  it('addWorktree with detach starts at the base with no branch', async () => {
    const { clone } = await setup();
    const wt = defaultWorktreePath(clone, 'fix/51');
    await addWorktree(clone, { path: wt, branch: 'fix/51', base: 'origin/main', existingBranch: false, detach: true });
    expect(await currentBranch(wt)).toBeNull();
    expect((await git(wt, 'rev-parse', 'HEAD')).trim()).toBe((await git(clone, 'rev-parse', 'origin/main')).trim());
    expect(await git(clone, 'branch', '--list', 'fix/51')).toBe('');
  });

  /** A contributor's two commits on fix/51, pushed to their fork (a local bare repo) and to the base's refs/pull/51/head. */
  async function forkPr(): Promise<{ clone: string; wt: string; fork: string }> {
    const { src, bare, clone } = await setup();
    const fork = join(dirname(src), 'fork.git');
    await git(dirname(src), 'clone', '-q', '--bare', src, fork);
    await git(src, 'checkout', '-q', '-b', 'fix/51');
    await commit(src, 'a.txt');
    await commit(src, 'b.txt');
    await git(src, 'push', '-q', bare, 'fix/51:refs/pull/51/head');
    await git(src, 'push', '-q', fork, 'fix/51');
    const wt = defaultWorktreePath(clone, 'fix/51');
    await addWorktree(clone, { path: wt, branch: 'fix/51', base: 'origin/main', existingBranch: false, detach: true });
    return { clone, wt, fork };
  }

  it("a fork PR branch counts only the commits the fork's PR head lacks", async () => {
    const { clone, wt, fork } = await forkPr();
    await ghForkCheckout(wt, fork, 51, 'fix/51');
    expect(await worktreeSafety(wt, 'origin/main')).toEqual({ dirty: 0, unpushed: 0 });
    await commit(wt, 'mine.txt');
    await commit(wt, 'mine2.txt');
    expect(await worktreeSafety(wt, 'origin/main')).toEqual({ dirty: 0, unpushed: 2 });
    expect(await branchSafety(clone, 'fix/51', 'origin/main')).toEqual({ unpushed: 2 });
  });

  it("a fork that can't be reached falls back to counting against the base, and the result says so", async () => {
    const { clone, wt } = await forkPr();
    await ghForkCheckout(wt, join(dirname(clone), 'missing-fork.git'), 51, 'fix/51');
    await commit(wt, 'mine.txt');
    expect(await worktreeSafety(wt, 'origin/main')).toEqual({ dirty: 0, unpushed: 3, notOnBase: 'origin/main' });
    expect(await branchSafety(clone, 'fix/51', 'origin/main')).toEqual({ unpushed: 3, notOnBase: 'origin/main' });
  });

  it('a fork PR checked out without maintainer edits (upstream refs/pull/<n>/head) is checked against that ref', async () => {
    const { src, bare, clone } = await setup();
    await git(src, 'checkout', '-q', '-b', 'contrib');
    await commit(src, 'a.txt');
    await git(src, 'push', '-q', bare, 'contrib:refs/pull/52/head');
    await git(clone, 'fetch', '-q', 'origin', 'refs/pull/52/head:patch-1');
    await git(clone, 'config', 'branch.patch-1.remote', 'origin');
    await git(clone, 'config', 'branch.patch-1.merge', 'refs/pull/52/head');
    expect(await branchSafety(clone, 'patch-1', 'origin/main')).toEqual({ unpushed: 0 });
    // The contributor force-pushed a commit we don't have: fall back to the base.
    await git(src, 'commit', '-q', '--amend', '-m', 'rewritten');
    await git(src, 'push', '-q', '-f', bare, 'contrib:refs/pull/52/head');
    expect(await branchSafety(clone, 'patch-1', 'origin/main')).toEqual({ unpushed: 1, notOnBase: 'origin/main' });
  });

  it('a branch whose remote was removed is not taken for a fork', async () => {
    const { clone } = await setup();
    await git(clone, 'branch', 'old');
    await git(clone, 'config', 'branch.old.remote', 'gone');
    await git(clone, 'config', 'branch.old.merge', 'refs/heads/old');
    expect(await branchSafety(clone, 'old', 'origin/main')).toEqual({ unpushed: 0 });
  });

  it('a same-repo PR branch tracks the remote and counts only local commits', async () => {
    const { src, bare, clone } = await setup();
    await git(src, 'checkout', '-q', '-b', 'feat/login');
    await commit(src, 'login.txt');
    await git(src, 'push', '-q', bare, 'feat/login');
    await git(clone, 'fetch', '-q', 'origin');
    const wt = defaultWorktreePath(clone, 'feat/login');
    await addWorktree(clone, { path: wt, branch: 'feat/login', base: 'origin/main', existingBranch: false, detach: true });
    await git(wt, 'checkout', '-q', '-b', 'feat/login', '--track', 'origin/feat/login'); // what gh does
    expect(await worktreeSafety(wt, 'origin/main')).toEqual({ dirty: 0, unpushed: 0 });
    await commit(wt, 'mine.txt');
    expect(await worktreeSafety(wt, 'origin/main')).toEqual({ dirty: 0, unpushed: 1 });
    expect(await branchSafety(clone, 'feat/login', 'origin/main')).toEqual({ unpushed: 1 });
  });
});

describe('checkoutPrWorktree', () => {
  /** A stand-in for gh: does the fork checkout in the worktree, then optionally fails like gh would. */
  const fakeGh = (forkUrl: string, branch: string, fail: boolean): GhRunner => async (cwd, args) => {
    await ghForkCheckout(cwd, forkUrl, Number(args[2]), branch);
    if (fail) throw new Error('gh: could not set up the branch');
    return '';
  };

  it('returns the branch gh checked out', async () => {
    const { src, bare, clone } = await setup();
    await git(src, 'checkout', '-q', '-b', 'contrib');
    await commit(src, 'a.txt');
    await git(src, 'push', '-q', bare, 'contrib:refs/pull/51/head');
    const path = defaultWorktreePath(clone, 'fix/51');
    const got = await checkoutPrWorktree(clone, {
      path, base: 'origin/main', number: 51, expectedBranch: 'fix/51', run: fakeGh('git@github.com:c/w.git', 'fix/51', false),
    });
    expect(got).toBe('fix/51');
    expect(await currentBranch(path)).toBe('fix/51');
  });

  it("passes ghBranch to gh, so a second fork's patch-1 does not land on the first's", async () => {
    const { src, bare, clone } = await setup();
    await git(src, 'checkout', '-q', '-b', 'alice');
    await commit(src, 'alice.txt');
    await git(src, 'push', '-q', bare, 'alice:refs/pull/10/head');
    await git(src, 'checkout', '-q', 'main');
    await git(src, 'checkout', '-q', '-b', 'bob');
    await commit(src, 'bob.txt');
    await git(src, 'push', '-q', bare, 'bob:refs/pull/12/head');
    await git(clone, 'fetch', '-q', 'origin', 'refs/pull/10/head:patch-1');
    const alice = (await git(clone, 'rev-parse', 'patch-1')).trim();
    const seen: string[][] = [];
    // Like gh: the local branch is --branch when given, else the head branch's name.
    const gh: GhRunner = async (cwd, args) => {
      seen.push(args);
      const i = args.indexOf('--branch');
      await ghForkCheckout(cwd, 'https://github.com/bob/widget.git', Number(args[2]), i >= 0 ? args[i + 1] : 'patch-1');
      return '';
    };
    const path = defaultWorktreePath(clone, 'bob/patch-1');
    const got = await checkoutPrWorktree(clone, {
      path, base: 'origin/main', number: 12, expectedBranch: 'bob/patch-1', ghBranch: 'bob/patch-1', run: gh,
    });
    expect(seen).toEqual([['pr', 'checkout', '12', '--branch', 'bob/patch-1']]);
    expect(got).toBe('bob/patch-1');
    expect((await git(clone, 'rev-parse', 'patch-1')).trim()).toBe(alice);
  });

  it('a failed gh removes the worktree and the branch it created', async () => {
    const { src, bare, clone } = await setup();
    await git(src, 'checkout', '-q', '-b', 'contrib');
    await commit(src, 'a.txt');
    await git(src, 'push', '-q', bare, 'contrib:refs/pull/51/head');
    const path = defaultWorktreePath(clone, 'fix/51');
    await expect(checkoutPrWorktree(clone, {
      path, base: 'origin/main', number: 51, expectedBranch: 'fix/51', run: fakeGh('git@github.com:c/w.git', 'fix/51', true),
    })).rejects.toThrow('could not set up the branch');
    expect(await listWorktrees(clone)).toHaveLength(1);
    expect(await listBranches(clone)).toEqual(['main']);
  });

  it('a failed gh keeps a branch that existed before', async () => {
    const { clone } = await setup();
    await git(clone, 'branch', 'fix/51');
    const path = defaultWorktreePath(clone, 'fix/51');
    const failing: GhRunner = async (cwd) => {
      await git(cwd, 'checkout', '-q', 'fix/51');
      throw new Error('gh: failed');
    };
    await expect(checkoutPrWorktree(clone, {
      path, base: 'origin/main', number: 51, expectedBranch: 'fix/51', run: failing,
    })).rejects.toThrow();
    expect(await listBranches(clone)).toContain('fix/51');
    expect(await listWorktrees(clone)).toHaveLength(1);
  });
});

describe('listRemoteUrls', () => {
  it('lists remotes in git remote order', async () => {
    const { bare, clone } = await setup();
    await git(clone, 'remote', 'add', 'upstream', bare);
    expect(await listRemoteUrls(clone)).toEqual([
      { name: 'origin', url: bare },
      { name: 'upstream', url: bare },
    ]);
  });
});

describe('branchUpstreams', () => {
  it("reads each branch's remote and merge config, URL remotes and refs/pull included", async () => {
    const { clone } = await setup();
    await git(clone, 'branch', 'feat/a.b', 'main');
    await git(clone, 'config', 'branch.feat/a.b.remote', 'https://github.com/bob/widget.git');
    await git(clone, 'config', 'branch.feat/a.b.merge', 'refs/heads/patch-1');
    await git(clone, 'branch', 'patch-1', 'main');
    await git(clone, 'config', 'branch.patch-1.remote', 'origin');
    await git(clone, 'config', 'branch.patch-1.merge', 'refs/pull/52/head');
    await git(clone, 'branch', 'loose', 'main');
    const up = await branchUpstreams(clone);
    expect(up.get('feat/a.b')).toEqual({ remote: 'https://github.com/bob/widget.git', merge: 'refs/heads/patch-1' });
    expect(up.get('patch-1')).toEqual({ remote: 'origin', merge: 'refs/pull/52/head' });
    expect(up.get('main')).toEqual({ remote: 'origin', merge: 'refs/heads/main' });
    expect(up.has('loose')).toBe(false);
  });

  it('is empty when no branch has an upstream', async () => {
    expect((await branchUpstreams(await makeRepo())).size).toBe(0);
  });
});
