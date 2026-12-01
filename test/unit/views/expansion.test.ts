import { describe, expect, it } from 'vitest';
import type { AppModel, WorktreeView } from '../../../src/model/types';
import { shownOnExpand } from '../../../src/views/expansion';

const wt = (p: string, state: WorktreeView['state']) =>
  ({ worktree: { path: p }, state, repo: '/r', sessions: [] }) as unknown as WorktreeView;
const main = wt('/r', 'main');
const feat = wt('/r/feat', 'active');
const gone = wt('/r/gone', 'orphaned');
const m = { repos: [{ root: '/r', worktrees: [main, feat, gone] }] } as unknown as AppModel;
const paths = (ws: WorktreeView[]) => ws.map((w) => w.worktree.path);

describe('shownOnExpand', () => {
  it('a worktree shows itself', () => {
    expect(paths(shownOnExpand({ kind: 'worktree', w: feat }, m, new Set(), new Set()))).toEqual(['/r/feat']);
  });

  it('a repo shows its expanded worktrees, and orphans only when their group is expanded', () => {
    const repo = { kind: 'repo' as const, r: m.repos[0] };
    const expanded = new Set(['/r/feat', '/r/gone']);
    expect(paths(shownOnExpand(repo, m, expanded, new Set()))).toEqual(['/r/feat']);
    expect(paths(shownOnExpand(repo, m, expanded, new Set(['/r'])))).toEqual(['/r/feat', '/r/gone']);
  });

  it('the Orphaned group shows its expanded orphans from the current model', () => {
    const group = { kind: 'orphanGroup' as const, repo: '/r', items: [] };
    expect(paths(shownOnExpand(group, m, new Set(['/r/gone', '/r/feat']), new Set()))).toEqual(['/r/gone']);
  });

  it('other nodes show nothing', () => {
    expect(shownOnExpand({ kind: 'files', w: feat }, m, new Set(['/r/feat']), new Set())).toEqual([]);
  });
});
