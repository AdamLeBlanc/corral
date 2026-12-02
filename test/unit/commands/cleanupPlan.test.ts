import { describe, expect, it } from 'vitest';
import { branchWarning, cleanupOptions } from '../../../src/commands/cleanupPlan';
import type { WorktreeView } from '../../../src/model/types';

function wt(o: { isMain?: boolean; prunable?: boolean } = {}): WorktreeView {
  return {
    repo: '/r',
    worktree: { path: '/r-wt', head: 'abc', branch: 'feat', isMain: o.isMain ?? false, prunable: o.prunable ?? false },
    state: 'active',
    sessions: [],
    registry: [],
    base: 'main',
  };
}

const clean = { dirty: 0, unpushed: 0 };

describe('cleanupOptions', () => {
  it('does not ask for the main worktree', () => {
    expect(cleanupOptions({ worktree: wt({ isMain: true }), otherLiveSessions: 0, safety: clean }).ask).toBe(false);
  });

  it('does not ask without a worktree', () => {
    expect(cleanupOptions({ worktree: null, otherLiveSessions: 0, safety: null })).toEqual({ ask: false, warning: null });
  });

  it('does not ask when other live sessions use the worktree', () => {
    expect(cleanupOptions({ worktree: wt(), otherLiveSessions: 1, safety: clean }).ask).toBe(false);
  });

  it('does not ask for a prunable worktree (directory deleted by hand)', () => {
    const r = cleanupOptions({ worktree: wt({ prunable: true }), otherLiveSessions: 0, safety: { dirty: 2, unpushed: 1 } });
    expect(r).toEqual({ ask: false, warning: null });
  });

  it('warns about dirty files', () => {
    expect(cleanupOptions({ worktree: wt(), otherLiveSessions: 0, safety: { dirty: 2, unpushed: 0 } })).toEqual({
      ask: true,
      warning: '2 uncommitted change(s) will be lost.',
    });
  });

  it('words commits on a fork-following branch as not on the base', () => {
    expect(
      cleanupOptions({ worktree: wt(), otherLiveSessions: 0, safety: { dirty: 2, unpushed: 3, notOnBase: 'origin/main' } }).warning,
    ).toBe(
      "2 uncommitted change(s) will be lost. If the branch is deleted, 3 commit(s) not on origin/main go with it. Corral could not compare the branch with the PR on GitHub, so any of these commits made here and not pushed will be lost.",
    );
  });
  it('warns about unpushed commits', () => {
    expect(cleanupOptions({ worktree: wt(), otherLiveSessions: 0, safety: { dirty: 0, unpushed: 3 } }).warning).toBe(
      '3 unpushed commit(s) will be lost.',
    );
  });

  it('warns about both', () => {
    expect(cleanupOptions({ worktree: wt(), otherLiveSessions: 0, safety: { dirty: 2, unpushed: 3 } }).warning).toBe(
      '2 uncommitted change(s) and 3 unpushed commit(s) will be lost.',
    );
  });

  it('has no warning when clean', () => {
    expect(cleanupOptions({ worktree: wt(), otherLiveSessions: 0, safety: clean })).toEqual({ ask: true, warning: null });
  });

  it('warns that safety could not be checked when unknown', () => {
    expect(cleanupOptions({ worktree: wt(), otherLiveSessions: 0, safety: null })).toEqual({
      ask: true,
      warning: 'Could not check for uncommitted or unpushed work.',
    });
  });
});

describe('branchWarning', () => {
  it('warns about unpushed commits on the branch of a prunable worktree', () => {
    expect(branchWarning({ unpushed: 2 })).toBe('If the branch is deleted, 2 unpushed commit(s) will be lost.');
  });

  it('has no warning when the branch has nothing unpushed', () => {
    expect(branchWarning({ unpushed: 0 })).toBeNull();
  });

  it('warns that the check failed when unknown', () => {
    expect(branchWarning(null)).toBe('Could not check for unpushed commits on the branch.');
  });
  it("says what was counted for a branch that follows a fork", () => {
    expect(branchWarning({ unpushed: 3, notOnBase: 'origin/main' })).toBe(
      "If the branch is deleted, 3 commit(s) not on origin/main go with it. Corral could not compare the branch with the PR on GitHub, so any of these commits made here and not pushed will be lost.",
    );
  });
});
