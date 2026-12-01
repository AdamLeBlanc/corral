import { describe, expect, it, vi } from 'vitest';
import { ownerWorktree, WorktreeData, type GitFns } from '../../../src/views/worktreeData';

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
};
const ROOT = [
  { name: 'node_modules', relPath: 'node_modules', isDir: true },
  { name: '.env', relPath: '.env', isDir: false },
  { name: 'a.ts', relPath: 'a.ts', isDir: false },
];
const NM = [{ name: 'x.js', relPath: 'node_modules/x.js', isDir: false }];
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(o: Partial<GitFns> = {}) {
  const fns: GitFns = {
    changedFiles: vi.fn(async () => ({ files: [{ path: 'a', kind: 'M' as const }], leftRef: 'L' })),
    aheadBehind: vi.fn(async () => ({ ahead: 1, behind: 2 })),
    listIgnored: vi.fn(async () => ['node_modules/', '.env']),
    listDir: vi.fn(async (_p: string, rel: string) => (rel === '' ? ROOT : NM)),
    ...o,
  };
  const changed: string[] = [];
  const d = new WorktreeData(fns, (p) => changed.push(p));
  return { fns, d, changed };
}
const A = { path: '/a', head: 'h', base: 'main' };
const B = { path: '/b', head: 'h', base: 'main' };

describe('WorktreeData', () => {
  it('caches changes and invalidating A does not refetch B', async () => {
    const { d, fns } = setup();
    await d.changes(A, 'branch');
    await d.changes(B, 'branch');
    await d.changes(A, 'branch');
    expect(fns.changedFiles).toHaveBeenCalledTimes(2);
    d.invalidate('/a');
    await d.changes(A, 'branch');
    await d.changes(B, 'branch');
    expect(fns.changedFiles).toHaveBeenCalledTimes(3);
  });

  it('invalidateAll refetches everything', async () => {
    const { d, fns } = setup();
    await d.changes(A, 'branch');
    await d.changes(B, 'branch');
    d.invalidateAll();
    await d.changes(A, 'branch');
    await d.changes(B, 'branch');
    expect(fns.changedFiles).toHaveBeenCalledTimes(4);
  });

  it('mode and head changes miss the cache', async () => {
    const { d, fns } = setup();
    await d.changes(A, 'branch');
    await d.changes(A, 'uncommitted');
    await d.changes({ ...A, head: 'h2' }, 'branch');
    expect(fns.changedFiles).toHaveBeenCalledTimes(3);
  });

  it('stats load lazily, notify, and tolerate aheadBehind failure', async () => {
    const { d, changed } = setup({ aheadBehind: vi.fn(async () => { throw new Error('boom'); }) });
    expect(d.stats(A, 'branch')).toBeUndefined();
    d.loadStats(A, 'branch');
    await tick();
    expect(d.stats(A, 'branch')).toEqual({ changed: 1, ahead: undefined, behind: undefined });
    expect(changed).toContain('/a');
  });

  it('a superseded result does not overwrite the current error state or stats', async () => {
    const first = deferred<{ files: never[]; leftRef: string }>();
    const calls = [first];
    const fn = vi.fn(() => (calls.length ? calls.shift()!.promise : Promise.resolve({ files: [], leftRef: 'L' })));
    const { d, changed } = setup({ changedFiles: fn as unknown as GitFns['changedFiles'] });
    const stale = d.changes(A, 'branch');
    d.invalidate('/a');
    await d.changes(A, 'branch'); // current result: success
    first.reject(new Error('late failure'));
    expect((await stale).error).toBe('late failure');
    await tick();
    expect(d.error('/a')).toBeUndefined();
    expect(changed).not.toContain('/a');
    // and the stale value never replaced the cached current one
    expect((await d.changes(A, 'branch')).error).toBeUndefined();
  });

  it('records an error for the current result and clears it on success', async () => {
    let fail = true;
    const { d, changed } = setup({
      changedFiles: vi.fn(async () => {
        if (fail) throw new Error('bad');
        return { files: [], leftRef: 'L' };
      }),
    });
    await d.changes(A, 'branch');
    await tick();
    expect(d.error('/a')).toBe('bad');
    expect(changed).toEqual(['/a']);
    fail = false;
    d.invalidate('/a');
    await d.changes(A, 'branch');
    await tick();
    expect(d.error('/a')).toBeUndefined();
  });

  it('flags ignored entries, including inside ignored folders', async () => {
    const { d } = setup();
    expect((await d.dirEntries('/a', '')).map((e) => e.ignored)).toEqual([true, true, false]);
    expect((await d.dirEntries('/a', 'node_modules'))[0].ignored).toBe(true);
  });

  it('caches the ignored set and each folder until the worktree is invalidated', async () => {
    const { d, fns } = setup();
    await d.dirEntries('/a', '');
    await d.dirEntries('/a', '');
    await d.dirEntries('/a', 'node_modules');
    expect(fns.listIgnored).toHaveBeenCalledTimes(1);
    expect(fns.listDir).toHaveBeenCalledTimes(2);
    d.invalidate('/b');
    await d.dirEntries('/a', '');
    expect(fns.listDir).toHaveBeenCalledTimes(2);
    d.invalidate('/a');
    await d.dirEntries('/a', '');
    expect(fns.listIgnored).toHaveBeenCalledTimes(2);
    expect(fns.listDir).toHaveBeenCalledTimes(3);
    d.invalidateAll();
    await d.dirEntries('/a', '');
    expect(fns.listIgnored).toHaveBeenCalledTimes(3);
    d.forget(new Set());
    await d.dirEntries('/a', '');
    expect(fns.listIgnored).toHaveBeenCalledTimes(4);
  });

  it('shows entries undimmed when the ignored lookup fails', async () => {
    const { d } = setup({ listIgnored: vi.fn(async () => { throw new Error('not a repo'); }) });
    expect((await d.dirEntries('/a', '')).every((e) => !e.ignored)).toBe(true);
  });
});

describe('ownerWorktree', () => {
  const wts = ['/r', '/r/.claude/worktrees/x', '/other'];
  it('attributes to the deepest containing worktree', () => {
    expect(ownerWorktree('/r/src/a.ts', wts)).toBe('/r');
    expect(ownerWorktree('/r/.claude/worktrees/x/src/a.ts', wts)).toBe('/r/.claude/worktrees/x');
    expect(ownerWorktree('/r/.claude/worktrees/x', wts)).toBe('/r/.claude/worktrees/x');
  });
  it('does not match sibling prefixes or unknown paths', () => {
    expect(ownerWorktree('/rx/a', wts)).toBeUndefined();
    expect(ownerWorktree('/nope', wts)).toBeUndefined();
  });
});
