import { describe, expect, it } from 'vitest';
import { listOpenPrs, parsePrList, parseRepoView, remoteForRepo, type GhRunner } from '../../../src/github/prs';

const PR_JSON = JSON.stringify([
  {
    number: 51, title: 'fix: disable optional locks', author: { login: 'Not-Ethan' },
    headRefName: 'main', baseRefName: 'main', isCrossRepository: true,
  },
]);
const REPO_JSON = JSON.stringify({ nameWithOwner: 'AdamLeBlanc/corral', url: 'https://github.com/AdamLeBlanc/corral' });
const PR = {
  number: 51, title: 'fix: disable optional locks', author: 'Not-Ethan', headRefName: 'main', baseRefName: 'main',
  isCrossRepository: true,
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
      'number,title,author,headRefName,baseRefName,isCrossRepository',
    ]);
    expect(calls).toContainEqual(['repo', 'view', '--json', 'nameWithOwner,url']);
  });
  it('returns null when gh fails', async () => {
    expect(await listOpenPrs('/repo', { run: async () => { throw new Error('not logged in'); } })).toBeNull();
    expect(await listOpenPrs('/repo', { run: async () => 'not json' })).toBeNull();
  });
});
