import { describe, expect, it } from 'vitest';
import {
  defaultSessionName, gpuChoices, orderWorktreeChoices, parseGpuList, validateNewBranchName,
} from '../../../src/commands/newSessionModel';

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
      'All GPUs', '0: A100 — 10/80 MiB', '1: A100 — 0/80 MiB', 'No GPU', 'Custom…',
    ]);
    expect(out[1].description).toBe('used by: s1');
    expect(out[2].description).toBe('used by: s1, s2');
    expect(out[0].value).toEqual({ mode: 'unset' });
    expect(out[1].value).toEqual({ mode: 'ids', ids: [0] });
    expect(out[3].value).toEqual({ mode: 'none' });
    expect(out[4].value).toBe('custom');
  });
  it('does not match index 1 against 10', () => {
    const out = gpuChoices([{ index: 1, name: 'x', memUsedMiB: 0, memTotalMiB: 1 }], [
      { sessionName: 's', env: { CUDA_VISIBLE_DEVICES: '10,11' } },
    ]);
    expect(out[1].description).toBeUndefined();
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
  it('joins repo basename and branch dir and sanitizes', () => {
    expect(defaultSessionName('/home/a/my.repo', 'feat/demo')).toBe('my-repo-feat-demo');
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
