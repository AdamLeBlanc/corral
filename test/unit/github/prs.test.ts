import { describe, expect, it } from 'vitest';
import { checkoutPr, listOpenPrs, parsePrList, parseRepoView, remoteForRepo, type GhRunner } from '../../../src/github/prs';

const PR_JSON = JSON.stringify([
  {
    number: 51, title: 'fix: disable optional locks', author: { login: 'Not-Ethan' },
    headRefName: 'main', headRepositoryOwner: { id: 'x', login: 'Not-Ethan' }, baseRefName: 'main', isCrossRepository: true,
  },
]);
const REPO_JSON = JSON.stringify({ nameWithOwner: 'AdamLeBlanc/corral', url: 'https://github.com/AdamLeBlanc/corral' });
const PR = {
  number: 51, title: 'fix: disable optional locks', author: 'Not-Ethan', headRefName: 'main', headOwner: 'Not-Ethan',
  baseRefName: 'main', isCrossRepository: true,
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
      'number,title,author,headRefName,headRepositoryOwner,baseRefName,isCrossRepository',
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
  it('rejects when gh fails', async () => {
    const run: GhRunner = async () => {
      throw new Error('gh: not found');
    };
    await expect(checkoutPr('/r', 51, { run })).rejects.toThrow('gh: not found');
  });
});
