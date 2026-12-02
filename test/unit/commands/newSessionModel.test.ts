import { gpuSummary } from '../../../src/env/gpu';
import { describe, expect, it } from 'vitest';
import {
  defaultSessionName, gpuChoices, orderWorktreeChoices, parseGpuList, prBranchName, prGhBranch, prLocalBranch, remoteBranchChoices,
  validateNewBranchName,
} from '../../../src/commands/newSessionModel';
import type { PullRequest } from '../../../src/github/prs';

describe('orderWorktreeChoices', () => {
  const wt = (path: string, branch: string | null, state: 'main' | 'active' | 'restorable' | 'orphaned') => ({
    path, branch, state,
  });
  it('orders new, choose-base, orphaned, other non-main, main', () => {
    const out = orderWorktreeChoices([
      wt('/r', 'main', 'main'), wt('/r.worktrees/a', 'a', 'active'), wt('/r.worktrees/o', 'o', 'orphaned'),
      wt('/r.worktrees/b', 'b', 'restorable'),
    ]);
    expect(out.map((i) => i.type)).toEqual(['new', 'newWithBase', 'existing', 'existing', 'existing', 'existing']);
    expect(out.slice(2).map((i) => (i.type === 'existing' ? i.path : ''))).toEqual([
      '/r.worktrees/o', '/r.worktrees/a', '/r.worktrees/b', '/r',
    ]);
    expect(out[2]).toMatchObject({ description: 'orphaned' });
    expect(out[3]).toMatchObject({ description: undefined });
  });
  it('labels detached worktrees by directory', () => {
    const out = orderWorktreeChoices([wt('/r.worktrees/x', null, 'active')]);
    expect(out[2]).toMatchObject({ label: 'x' });
  });
});

describe('gpuChoices', () => {
  const gpus = [
    { index: 0, name: 'A100', memUsedMiB: 10, memTotalMiB: 80 },
    { index: 1, name: 'A100', memUsedMiB: 0, memTotalMiB: 80 },
  ];
  it('lists all, each gpu with used-by, then none and custom', () => {
    const out = gpuChoices(gpus, [
      { sessionName: 's1', env: { CUDA_VISIBLE_DEVICES: '0,1' } },
      { sessionName: 's2', env: { CUDA_VISIBLE_DEVICES: '1' } },
      { sessionName: 's3', env: { CUDA_VISIBLE_DEVICES: '' } },
      { sessionName: 's4', env: {} },
    ]);
    expect(out.map((i) => i.label)).toEqual([
      'All GPUs', 'GPU 0: A100 — 10/80 MiB', 'GPU 1: A100 — 0/80 MiB', 'CPU only', 'Custom…',
    ]);
    // Each item states the exact CUDA_VISIBLE_DEVICES it sets.
    expect(out[0].description).toBe('CUDA_VISIBLE_DEVICES unset');
    expect(out[1].description).toBe('CUDA_VISIBLE_DEVICES=0 · used by: s1');
    expect(out[2].description).toBe('CUDA_VISIBLE_DEVICES=1 · used by: s1, s2');
    expect(out[3].description).toBe('CUDA_VISIBLE_DEVICES empty: hides every GPU');
    // QuickPick filters on labels: typing "gpu" must not surface the no-GPU choice.
    expect(out[3].label.toLowerCase()).not.toContain('gpu');
    expect(out[0].value).toEqual({ mode: 'unset' });
    expect(out[1].value).toEqual({ mode: 'ids', ids: [0] });
    expect(out[3].value).toEqual({ mode: 'none' });
    expect(out[4].value).toBe('custom');
  });
  it('does not match index 1 against 10', () => {
    const out = gpuChoices([{ index: 1, name: 'x', memUsedMiB: 0, memTotalMiB: 1 }], [
      { sessionName: 's', env: { CUDA_VISIBLE_DEVICES: '10,11' } },
    ]);
    expect(out[1].description).toBe('CUDA_VISIBLE_DEVICES=1');
  });
});

describe('gpuSummary', () => {
  it('describes a session env', () => {
    expect(gpuSummary({})).toBeUndefined();
    expect(gpuSummary({ CUDA_VISIBLE_DEVICES: '' })).toBe('CPU only');
    expect(gpuSummary({ CUDA_VISIBLE_DEVICES: '0' })).toBe('GPU 0');
    expect(gpuSummary({ CUDA_VISIBLE_DEVICES: '0,2' })).toBe('GPU 0,2');
  });
});

describe('parseGpuList', () => {
  it('parses comma lists', () => {
    expect(parseGpuList('0, 2')).toEqual([0, 2]);
    expect(parseGpuList('3')).toEqual([3]);
  });
  it('rejects bad input', () => {
    for (const s of ['', 'a', '1,,2', '-1', '1.5']) expect(parseGpuList(s)).toBeNull();
  });
});

describe('defaultSessionName', () => {
  it('uses the last segment of the branch', () => {
    expect(defaultSessionName('/home/a/my.repo', 'feat/demo', { defaultBranch: 'origin/main' })).toBe('demo');
    expect(defaultSessionName('/home/a/my.repo', 'pr-51', { defaultBranch: 'main' })).toBe('pr-51');
    expect(defaultSessionName('/r/corral', 'release/v1.2', { defaultBranch: 'main' })).toBe('v1-2');
  });
  it('prefixes the repo for the default branch and detached worktrees', () => {
    expect(defaultSessionName('/home/a/my.repo', 'main', { defaultBranch: 'origin/main' })).toBe('my-repo-main');
    expect(defaultSessionName('/r/corral', 'feat-x-review-1', { defaultBranch: 'main', detached: true }))
      .toBe('corral-feat-x-review-1');
  });
});

describe('PR choices', () => {
  const pr = (number: number, isCrossRepository = true, headRefName = `fix/${number}`): PullRequest => ({
    number, title: 'fix: disable optional locks', author: 'Not-Ethan', headRefName, headOwner: 'Not-Ethan',
    headRepo: 'corral', baseRefName: 'main', isCrossRepository,
  });
  const owns = (...pairs: Array<[string, PullRequest]>) => new Map(pairs);
  it('prLocalBranch follows gh: the head branch, owner-prefixed when a fork head shadows the default branch', () => {
    expect(prLocalBranch(pr(51), 'origin/main')).toBe('fix/51');
    expect(prLocalBranch(pr(52, false, 'feat/login'), 'main')).toBe('feat/login');
    expect(prLocalBranch(pr(53, true, 'main'), 'origin/main')).toBe('Not-Ethan/main');
    expect(prLocalBranch(pr(54, false, 'main'), 'main')).toBe('main');
  });
  it('lists PRs after worktrees and before local branches', () => {
    const out = orderWorktreeChoices(
      [{ path: '/r', branch: 'main', state: 'main' }, { path: '/r.worktrees/a', branch: 'a', state: 'active' }],
      ['main', 'a', 'loose'], [], [pr(51)],
    );
    expect(out.map((i) => i.type)).toEqual(['new', 'newWithBase', 'existing', 'existing', 'pr', 'branch']);
    expect(out[4]).toMatchObject({
      label: '$(git-pull-request) #51 fix: disable optional locks (PR)', description: 'Not-Ethan · fork',
    });
    const same = orderWorktreeChoices([], [], [], [pr(52, false)]);
    expect(same[2]).toMatchObject({ type: 'pr', description: 'Not-Ethan · branch' });
  });
  it('a PR with a worktree is not listed twice', () => {
    const p = pr(51);
    const out = orderWorktreeChoices(
      [{ path: '/r.worktrees/fix-51', branch: 'fix/51', state: 'active' }], ['fix/51'], [], [p], owns(['fix/51', p]),
    );
    expect(out.some((i) => i.type === 'pr')).toBe(false);
    expect(out[2]).toMatchObject({ type: 'existing', label: 'fix/51 (PR)', description: 'PR #51' });
    const orphan = orderWorktreeChoices(
      [{ path: '/r.worktrees/fix-51', branch: 'fix/51', state: 'orphaned' }], [], [], [p], owns(['fix/51', p]),
    );
    expect(orphan[2]).toMatchObject({ description: 'orphaned · PR #51' });
  });
  it("a PR's local branch without a worktree stays listed beside its PR", () => {
    const p = pr(51);
    const out = orderWorktreeChoices([], ['fix/51'], [], [p], owns(['fix/51', p]));
    expect(out.map((i) => i.type)).toEqual(['new', 'newWithBase', 'pr', 'branch']);
    expect(out[3]).toMatchObject({ branch: 'fix/51', label: '$(git-branch) fix/51 (PR)', description: 'existing branch · PR #51' });
    const plain = orderWorktreeChoices([{ path: '/r.worktrees/a', branch: 'a', state: 'active' }], ['loose'], [], [p]);
    expect(plain.filter((i) => i.label.includes('(PR)')).map((i) => i.type)).toEqual(['pr']);
  });
  it('fork PRs that share a head branch name are told apart by which PR owns the branch', () => {
    const alice = { ...pr(10, true, 'patch-1'), headOwner: 'alice' };
    const bob = { ...pr(12, true, 'patch-1'), headOwner: 'bob' };
    const out = orderWorktreeChoices(
      [{ path: '/r.worktrees/patch-1', branch: 'patch-1', state: 'active' }], ['patch-1', 'develop'], [], [alice, bob],
      owns(['patch-1', alice]),
    );
    expect(out[2]).toMatchObject({ type: 'existing', description: 'PR #10' });
    expect(out.filter((i) => i.type === 'pr').map((i) => (i.type === 'pr' ? i.pr.number : 0))).toEqual([12]);
    expect(out.find((i) => i.type === 'branch')).toMatchObject({ branch: 'develop', label: '$(git-branch) develop' });
  });
  it("prGhBranch passes --branch only when the name differs from the head branch, leaving gh's own naming otherwise", () => {
    const bob = { ...pr(12, true, 'patch-1'), headOwner: 'bob' };
    expect(prGhBranch(bob, 'patch-1')).toBeUndefined();
    expect(prGhBranch(bob, 'bob/patch-1')).toBe('bob/patch-1');
  });
  it('prBranchName reuses the branch the PR owns, else picks a name no other branch has', () => {
    const bob = { ...pr(12, true, 'patch-1'), headOwner: 'bob' };
    expect(prBranchName(bob, 'main', [], owns())).toBe('patch-1');
    expect(prBranchName(bob, 'main', ['patch-1'], owns(['patch-1', pr(10, true, 'patch-1')]))).toBe('bob/patch-1');
    expect(prBranchName(bob, 'main', ['patch-1', 'bob/patch-1'], owns())).toBe('pr-12');
    expect(prBranchName(bob, 'main', ['patch-1', 'bob/patch-1', 'pr-12'], owns())).toBe('pr-12-2');
    expect(prBranchName(bob, 'main', ['patch-1', 'mine'], owns(['mine', bob]))).toBe('mine');
  });
  it("a same-repo PR's branch is not listed again as a remote branch; a fork's same-named branch is", () => {
    const remotes = [{ remote: 'origin', branch: 'feat/login' }, { remote: 'origin', branch: 'other' }];
    const same = orderWorktreeChoices([], [], remotes, [pr(60, false, 'feat/login')]);
    expect(same.filter((i) => i.type === 'remote').map((i) => i.label)).toEqual(['$(cloud) other']);
    const fork = orderWorktreeChoices([], [], remotes, [pr(60, true, 'feat/login')]);
    expect(fork.filter((i) => i.type === 'remote')).toHaveLength(2);
  });
});

describe('validateNewBranchName', () => {
  it('rejects empty and existing', () => {
    expect(validateNewBranchName('', ['a'])).toMatch(/required/i);
    expect(validateNewBranchName('a', ['a'])).toMatch(/exists/i);
    expect(validateNewBranchName('b', ['a'])).toBeNull();
  });
});

describe('orderWorktreeChoices with branches', () => {
  it('appends local branches without a worktree after the worktrees', () => {
    const out = orderWorktreeChoices(
      [{ path: '/r', branch: 'main', state: 'main' }, { path: '/r.worktrees/a', branch: 'a', state: 'active' }],
      ['main', 'a', 'b', 'c'],
    );
    expect(out.map((i) => i.label)).toEqual([
      '$(add) New worktree…', '$(git-branch) Choose base…', 'a', 'main', '$(git-branch) b', '$(git-branch) c',
    ]);
    expect(out[4]).toMatchObject({ type: 'branch', branch: 'b', description: 'existing branch' });
  });
});

describe('remoteBranchChoices', () => {
  it('drops remote branches that have a local branch', () => {
    const out = remoteBranchChoices(
      [{ remote: 'origin', branch: 'main' }, { remote: 'origin', branch: 'feat/new' }],
      ['main'],
    );
    expect(out).toEqual([
      { type: 'remote', label: '$(cloud) feat/new', description: 'remote branch · origin', branch: 'feat/new', remote: 'origin' },
    ]);
  });
  it('shows a name present on two remotes once, tracking the first', () => {
    const out = remoteBranchChoices(
      [{ remote: 'origin', branch: 'x' }, { remote: 'upstream', branch: 'x' }],
      [],
    );
    expect(out).toMatchObject([{ branch: 'x', remote: 'origin', description: 'remote branch · origin, upstream' }]);
  });
  it('tracks the first remote when one remote name prefixes another', () => {
    const out = remoteBranchChoices(
      [{ remote: 'origin', branch: 'x' }, { remote: 'origin-x', branch: 'x' }],
      [],
    );
    expect(out).toMatchObject([{ branch: 'x', remote: 'origin' }]);
  });
});

describe('orderWorktreeChoices with remotes', () => {
  it('appends remote choices after local branches', () => {
    const out = orderWorktreeChoices(
      [{ path: '/r', branch: 'main', state: 'main' }],
      ['main', 'b'],
      [{ remote: 'origin', branch: 'b' }, { remote: 'origin', branch: 'c' }],
    );
    expect(out.map((i) => i.label)).toEqual([
      '$(add) New worktree…', '$(git-branch) Choose base…', 'main', '$(git-branch) b', '$(cloud) c',
    ]);
  });
});
