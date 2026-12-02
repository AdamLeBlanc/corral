import { describe, expect, it } from 'vitest';
import { checkoutPr, listOpenPrs, matchPrBranches, parsePrList, parseRepoView, remoteForRepo, type GhRunner } from '../../../src/github/prs';

const PR_JSON = JSON.stringify([
  {
    number: 51, title: 'fix: disable optional locks', author: { login: 'Not-Ethan' },
    headRefName: 'main', headRepositoryOwner: { id: 'x', login: 'Not-Ethan' }, headRepository: { id: 'y', name: 'corral' },
    baseRefName: 'main', isCrossRepository: true,
  },
]);
const REPO_JSON = JSON.stringify({ nameWithOwner: 'AdamLeBlanc/corral', url: 'https://github.com/AdamLeBlanc/corral' });
const PR = {
  number: 51, title: 'fix: disable optional locks', author: 'Not-Ethan', headRefName: 'main', headOwner: 'Not-Ethan',
  headRepo: 'corral', baseRefName: 'main', isCrossRepository: true,
};

describe('parsePrList', () => {
  it('maps gh JSON', () => {
    expect(parsePrList(PR_JSON)).toEqual([PR]);
  });
});

describe('parseRepoView', () => {
  it('maps gh JSON', () => {
    expect(parseRepoView(REPO_JSON)).toEqual({ nameWithOwner: 'AdamLeBlanc/corral', url: 'https://github.com/AdamLeBlanc/corral' });
  });
});

describe('remoteForRepo', () => {
  it('matches https, ssh and scp forms, case-insensitively', () => {
    for (const url of [
      'https://github.com/adamleblanc/corral.git',
      'git@github.com:AdamLeBlanc/corral.git',
      'ssh://git@github.com/AdamLeBlanc/corral/',
    ]) {
      expect(remoteForRepo([{ name: 'r', url }], 'AdamLeBlanc/corral')).toBe('r');
    }
  });
  it('picks the remote that matches the base repo, not origin', () => {
    const remotes = [
      { name: 'origin', url: 'git@github.com:me/corral.git' },
      { name: 'upstream', url: 'https://github.com/AdamLeBlanc/corral' },
    ];
    expect(remoteForRepo(remotes, 'AdamLeBlanc/corral')).toBe('upstream');
    expect(remoteForRepo(remotes, 'someone/else')).toBeNull();
    expect(remoteForRepo([{ name: 'd', url: 'https://github.com/AdamLeBlanc/corral-docs' }], 'AdamLeBlanc/corral')).toBeNull();
  });
});

describe('listOpenPrs', () => {
  it('calls gh with argv', async () => {
    const calls: string[][] = [];
    const run: GhRunner = async (_cwd, args) => {
      calls.push(args);
      return args[0] === 'pr' ? PR_JSON : REPO_JSON;
    };
    expect(await listOpenPrs('/repo', { run })).toEqual({
      prs: [PR], base: { nameWithOwner: 'AdamLeBlanc/corral', url: 'https://github.com/AdamLeBlanc/corral' },
    });
    expect(calls).toContainEqual([
      'pr', 'list', '--state', 'open', '--limit', '100', '--json',
      'number,title,author,headRefName,headRepositoryOwner,headRepository,baseRefName,isCrossRepository',
    ]);
    expect(calls).toContainEqual(['repo', 'view', '--json', 'nameWithOwner,url']);
  });
  it('returns null when gh fails', async () => {
    expect(await listOpenPrs('/repo', { run: async () => { throw new Error('not logged in'); } })).toBeNull();
    expect(await listOpenPrs('/repo', { run: async () => 'not json' })).toBeNull();
  });
});

describe('checkoutPr', () => {
  it('runs gh pr checkout <n> in the worktree', async () => {
    const calls: Array<[string, string[]]> = [];
    const run: GhRunner = async (cwd, args) => {
      calls.push([cwd, args]);
      return '';
    };
    await checkoutPr('/r.worktrees/fix-51', 51, { run });
    expect(calls).toEqual([['/r.worktrees/fix-51', ['pr', 'checkout', '51']]]);
  });
  it('names the local branch with -b when given one', async () => {
    const calls: string[][] = [];
    await checkoutPr('/r', 12, { branch: 'bob/patch-1', run: async (_cwd, args) => { calls.push(args); return ''; } });
    expect(calls).toEqual([['pr', 'checkout', '12', '--branch', 'bob/patch-1']]);
  });
  it('rejects when gh fails', async () => {
    const run: GhRunner = async () => {
      throw new Error('gh: not found');
    };
    await expect(checkoutPr('/r', 51, { run })).rejects.toThrow('gh: not found');
  });
});

describe('matchPrBranches', () => {
  const base = 'AdamLeBlanc/corral';
  const remotes = [
    { name: 'origin', url: 'git@github.com:AdamLeBlanc/corral.git' },
    { name: 'bob', url: 'https://github.com/bob/corral.git' },
  ];
  const pr = (number: number, headOwner: string, headRefName: string): typeof PR => ({
    ...PR, number, headOwner, headRefName, isCrossRepository: headOwner !== 'AdamLeBlanc',
  });
  const alice10 = pr(10, 'alice', 'patch-1');
  const bob12 = pr(12, 'bob', 'patch-1');
  const same20 = pr(20, 'AdamLeBlanc', 'feat/login');
  const forkDevelop = pr(30, 'carol', 'develop');
  const prs = [alice10, bob12, same20, forkDevelop];
  const match = (upstreams: Record<string, { remote: string | null; merge: string | null }>, branches = Object.keys(upstreams)) =>
    matchPrBranches({ branches, upstreams: new Map(Object.entries(upstreams)), remotes, baseRepo: base, prs });

  it('tells fork PRs with the same head branch apart by their upstream', () => {
    const got = match({
      'patch-1': { remote: 'https://github.com/alice/corral.git', merge: 'refs/heads/patch-1' },
      'bob/patch-1': { remote: 'origin', merge: 'refs/pull/12/head' },
    });
    expect(got.get('patch-1')?.number).toBe(10);
    expect(got.get('bob/patch-1')?.number).toBe(12);
  });
  it('follows a fork added as a named remote', () => {
    expect(match({ x: { remote: 'bob', merge: 'refs/heads/patch-1' } }).get('x')?.number).toBe(12);
  });
  it('never matches a fork PR on the bare branch name', () => {
    expect(match({ develop: { remote: 'origin', merge: 'refs/heads/develop' } }, ['develop', 'patch-1']).size).toBe(0);
  });
  it('ignores refs/pull from a remote that is not the base repo', () => {
    expect(match({ y: { remote: 'bob', merge: 'refs/pull/12/head' } }).size).toBe(0);
  });
  it('matches a same-repo PR by upstream, or by name when the branch has no upstream', () => {
    expect(match({ 'feat/login': { remote: 'origin', merge: 'refs/heads/feat/login' } }).get('feat/login')?.number).toBe(20);
    expect(match({}, ['feat/login']).get('feat/login')?.number).toBe(20);
    expect(match({ 'feat/login': { remote: 'bob', merge: 'refs/heads/feat/login' } }).size).toBe(0);
    // Branched from origin/main and pushed without -u: still the author's own branch.
    expect(match({ 'feat/login': { remote: 'origin', merge: 'refs/heads/main' } }).get('feat/login')?.number).toBe(20);
  });
});
