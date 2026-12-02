import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addWorktree, defaultWorktreePath, deleteBranch, fetchPullRequest, listRemoteUrls, worktreeSafety,
} from '../../../src/git/worktrees';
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

const rev = async (cwd: string, ref: string): Promise<string> => (await git(cwd, 'rev-parse', ref)).trim();

/** Commits a file on branch in src (creating it from main) and pushes it to the bare repo as refs/pull/<n>/head. */
async function openPr(src: string, bare: string, n: number, branch: string, file: string): Promise<string> {
  await git(src, 'checkout', '-q', '-B', branch, 'main');
  await writeIn(src, file, `${file}\n`);
  await git(src, 'add', '.');
  await git(src, 'commit', '-q', '-m', file);
  await git(src, 'push', '-q', '-f', bare, `${branch}:refs/pull/${n}/head`);
  await git(src, 'checkout', '-q', 'main');
  return rev(src, branch);
}

describe('fetchPullRequest', () => {
  it('fetches the PR into pr-7 and sets its upstream', async () => {
    const { src, bare, clone } = await setup();
    const tip = await openPr(src, bare, 7, 'contrib', 'pr.txt');
    await fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' });
    expect(await rev(clone, 'pr-7')).toBe(tip);
    expect((await git(clone, 'config', 'branch.pr-7.remote')).trim()).toBe('origin');
    // A per-PR refspec gives pr-7 a real remote-tracking upstream.
    expect((await git(clone, 'rev-parse', '--abbrev-ref', 'pr-7@{upstream}')).trim()).toBe('origin/pr/7');
    expect((await git(clone, 'config', 'branch.pr-7.merge')).trim()).toBe('refs/pull/7/head');
    const wt = defaultWorktreePath(clone, 'pr-7');
    await addWorktree(clone, { path: wt, branch: 'pr-7', existingBranch: true });
    expect(await rev(wt, 'HEAD')).toBe(tip);
  });

  it('git pull picks up new PR commits', async () => {
    const { src, bare, clone } = await setup();
    await openPr(src, bare, 7, 'contrib', 'pr.txt');
    await fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' });
    const wt = defaultWorktreePath(clone, 'pr-7');
    await addWorktree(clone, { path: wt, branch: 'pr-7', existingBranch: true });
    await git(src, 'checkout', '-q', 'contrib');
    await writeIn(src, 'more.txt', 'more\n');
    await git(src, 'add', '.');
    await git(src, 'commit', '-q', '-m', 'more');
    await git(src, 'push', '-q', bare, 'contrib:refs/pull/7/head');
    const newTip = await rev(src, 'contrib');
    await git(wt, 'pull', '-q', '--ff-only');
    expect(await rev(wt, 'HEAD')).toBe(newTip);
  });

  it('fork head named main', async () => {
    const { src, bare, clone } = await setup();
    const before = await rev(clone, 'main');
    // A fork's branch called main: push a divergent commit as the PR without touching the bare repo's main.
    const tip = await openPr(src, bare, 8, 'fork-main', 'fork.txt');
    await fetchPullRequest(clone, { source: 'origin', number: 8, branch: 'pr-8' });
    expect(await rev(clone, 'pr-8')).toBe(tip);
    expect(await rev(clone, 'main')).toBe(before);
  });

  it('refuses to overwrite local commits', async () => {
    const { src, bare, clone } = await setup();
    await openPr(src, bare, 7, 'contrib', 'pr.txt');
    await fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' });
    await git(clone, 'checkout', '-q', 'pr-7');
    await writeIn(clone, 'mine.txt', 'mine\n');
    await git(clone, 'add', '.');
    await git(clone, 'commit', '-q', '-m', 'mine');
    await git(clone, 'checkout', '-q', 'main');
    const mine = await rev(clone, 'pr-7');
    await openPr(src, bare, 7, 'rewritten', 'other.txt'); // force-pushed, unrelated to the local commit
    await expect(fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' })).rejects.toThrow();
    expect(await rev(clone, 'pr-7')).toBe(mine);
  });

  it('fetches from a URL source', async () => {
    const { src, bare, clone } = await setup();
    const tip = await openPr(src, bare, 7, 'contrib', 'pr.txt');
    await fetchPullRequest(clone, { source: bare, number: 7, branch: 'pr-7' });
    expect(await rev(clone, 'pr-7')).toBe(tip);
    expect((await git(clone, 'config', 'branch.pr-7.remote')).trim()).toBe(bare);
  });
});

describe('fetchPullRequest on an existing pr-N', () => {
  it('an untouched PR worktree has nothing unpushed', async () => {
    const { src, bare, clone } = await setup();
    await openPr(src, bare, 7, 'contrib', 'pr.txt');
    await fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' });
    const wt = defaultWorktreePath(clone, 'pr-7');
    await addWorktree(clone, { path: wt, branch: 'pr-7', existingBranch: true });
    expect(await worktreeSafety(wt, 'origin/main')).toEqual({ dirty: 0, unpushed: 0 });
  });

  it('fetching twice does not duplicate the refspec', async () => {
    const { src, bare, clone } = await setup();
    await openPr(src, bare, 7, 'contrib', 'pr.txt');
    await fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' });
    await fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' });
    const specs = (await git(clone, 'config', '--get-all', 'remote.origin.fetch')).split('\n').filter(Boolean);
    expect(specs.filter((s) => s.includes('refs/pull/7/head'))).toHaveLength(1);
  });

  it('fast-forwards a pr-N that is behind the PR', async () => {
    const { src, bare, clone } = await setup();
    await openPr(src, bare, 7, 'contrib', 'pr.txt');
    await fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' });
    await git(src, 'checkout', '-q', 'contrib');
    await writeIn(src, 'more.txt', 'more\n');
    await git(src, 'add', '.');
    await git(src, 'commit', '-q', '-m', 'more');
    await git(src, 'push', '-q', bare, 'contrib:refs/pull/7/head');
    await fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' });
    expect(await rev(clone, 'pr-7')).toBe(await rev(src, 'contrib'));
  });

  it('refuses a pr-N with local commits and says how to open it', async () => {
    const { src, bare, clone } = await setup();
    await openPr(src, bare, 7, 'contrib', 'pr.txt');
    await fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' });
    await git(clone, 'checkout', '-q', 'pr-7');
    await writeIn(clone, 'mine.txt', 'mine\n');
    await git(clone, 'add', '.');
    await git(clone, 'commit', '-q', '-m', 'mine');
    await git(clone, 'checkout', '-q', 'main');
    const mine = await rev(clone, 'pr-7');
    await expect(fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' })).rejects.toThrow(
      /pr-7 has commits that are not in the PR/,
    );
    expect(await rev(clone, 'pr-7')).toBe(mine);
  });

  it('deleteBranch removes the PR refspec and tracking ref', async () => {
    const { src, bare, clone } = await setup();
    await openPr(src, bare, 7, 'contrib', 'pr.txt');
    await fetchPullRequest(clone, { source: 'origin', number: 7, branch: 'pr-7' });
    await deleteBranch(clone, 'pr-7');
    expect(await git(clone, 'config', '--get-all', 'remote.origin.fetch')).not.toContain('refs/pull/7/head');
    expect(await git(clone, 'for-each-ref', 'refs/remotes/origin/pr')).toBe('');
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
