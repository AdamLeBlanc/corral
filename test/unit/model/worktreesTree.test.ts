import { describe, expect, it } from 'vitest';
import {
  buildFileTree, buildWorktreesRoot, orphanLabel, repoChildren, worktreeChildren, worktreeDescription, worktreeLabel,
} from '../../../src/model/worktreesTree';
import type { AppModel, RepoView, SessionView, WorktreeState, WorktreeView } from '../../../src/model/types';

const wv = (name: string, state: WorktreeState, o: Partial<WorktreeView> = {}): WorktreeView => ({
  repo: '/r',
  worktree: { path: `/r/${name}`, head: 'abc', branch: name, isMain: state === 'main', prunable: false },
  state, sessions: [], registry: [], base: 'main', ...o,
});
const repo = (root: string, worktrees: WorktreeView[]): RepoView => ({ root, worktrees });
const model = (repos: RepoView[]): AppModel => ({
  tmuxAvailable: true, serverRunning: true, sessions: [], restorable: [], repos, waitingCount: 0, otherWaitingCount: 0,
});
const fiveWorktrees = (): WorktreeView[] => [
  wv('o1', 'orphaned'), wv('r1', 'restorable'), wv('a1', 'active'), wv('main', 'main'), wv('o2', 'orphaned'),
];

describe('worktrees tree', () => {
  it('flattens a single repo and orders main, active, restorable, orphan group', () => {
    const root = buildWorktreesRoot(model([repo('/r', fiveWorktrees())]));
    expect(root.map((n) => n.kind)).toEqual(['worktree', 'worktree', 'worktree', 'orphanGroup']);
    expect(root.flatMap((n) => (n.kind === 'worktree' ? [n.w.state] : []))).toEqual(['main', 'active', 'restorable']);
    const g = root[3];
    expect(g.kind === 'orphanGroup' && g.items.length).toBe(2);
    expect(orphanLabel(2)).toBe('Orphaned (2)');
  });

  it('keeps repo nodes when there are two repos', () => {
    const root = buildWorktreesRoot(model([repo('/r', fiveWorktrees()), repo('/s', [wv('main', 'main')])]));
    expect(root.map((n) => n.kind)).toEqual(['repo', 'repo']);
    expect(repoChildren(repo('/s', [wv('main', 'main')])).map((n) => n.kind)).toEqual(['worktree']);
  });

  it('shows nothing for no repos and no orphan group when none are orphaned', () => {
    expect(buildWorktreesRoot(model([]))).toEqual([]);
    expect(repoChildren(repo('/r', [wv('main', 'main')])).map((n) => n.kind)).toEqual(['worktree']);
  });

  it('worktree children: changes, files, and sessions only when live', () => {
    expect(worktreeChildren(wv('a', 'active')).map((n) => n.kind)).toEqual(['changes', 'files']);
    const s = { session: { id: '$1' } } as SessionView;
    expect(worktreeChildren(wv('a', 'active', { sessions: [s] })).map((n) => n.kind)).toEqual(['changes', 'files', 'sessions']);
  });

  it('labels and descriptions', () => {
    expect(worktreeLabel(wv('feat/x', 'active'))).toBe('feat/x');
    const detached = wv('d', 'orphaned');
    detached.worktree.branch = null;
    expect(worktreeLabel(detached)).toBe('(detached)');
    expect(worktreeDescription(wv('a', 'active'))).toBe('● active');
    expect(worktreeDescription(wv('a', 'restorable'), { changed: 3, ahead: 1, behind: 2 })).toBe('⟲ restorable · +3 ↑1 ↓2');
    expect(worktreeDescription(wv('a', 'orphaned'), { changed: 0, ahead: 0, behind: 0 })).toBe('○ orphaned · +0 ↑0 ↓0');
    expect(worktreeDescription(wv('m', 'main'), { changed: 2 })).toBe('main · +2');
  });
});

describe('buildFileTree', () => {
  it('sorts dirs before files, alphabetically', () => {
    const t = buildFileTree(['b.txt', 'src/a.ts', 'src/lib/x.ts', 'a.txt']);
    expect([...t.children!.keys()]).toEqual(['src', 'a.txt', 'b.txt']);
    const src = t.children!.get('src')!;
    expect([...src.children!.keys()]).toEqual(['lib', 'a.ts']);
    expect(src.relPath).toBe('src');
    expect(src.children!.get('lib')!.children!.get('x.ts')!.relPath).toBe('src/lib/x.ts');
    expect(t.children!.get('a.txt')!.children).toBeNull();
  });
});
