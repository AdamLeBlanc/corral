import { describe, expect, it } from 'vitest';
import { canAdopt, canPin, canUnpin, resolveCwdForNewShell, windowHasAgent } from '../../../src/commands/targets';
import type { SessionView, WindowView } from '../../../src/model/types';

function view(path: string, worktree?: string): SessionView {
  return {
    session: {
      id: '$1', name: 's', path, attached: 0, activity: 0, isView: false,
      tags: worktree ? { id: 'u', provider: 'claude', worktree, repo: '/r', branch: 'b', base: 'main' } : null,
    },
    windows: [], managed: !!worktree, related: true, pinned: false, status: 'unknown', statusSince: 0, waiting: false, agentPaneId: null,
  };
}

describe('resolveCwdForNewShell', () => {
  it('uses the worktree tag for managed sessions', () => {
    expect(resolveCwdForNewShell(view('/elsewhere', '/wt/my tree'))).toBe('/wt/my tree');
  });
  it('uses the session path for unmanaged sessions, including spaces', () => {
    expect(resolveCwdForNewShell(view('/home/a b/proj'))).toBe('/home/a b/proj');
  });
});

describe('guards', () => {
  const win = (panes: Array<{ id: string; isAgent: boolean }>) => ({ id: '@1', panes }) as unknown as WindowView;
  it('windowHasAgent detects agent panes by flag or agentPaneId', () => {
    const s = { ...view('/p', '/w'), agentPaneId: '%2' };
    expect(windowHasAgent(s, win([{ id: '%1', isAgent: false }, { id: '%2', isAgent: false }]))).toBe(true);
    expect(windowHasAgent(view('/p'), win([{ id: '%1', isAgent: true }]))).toBe(true);
    expect(windowHasAgent(s, win([{ id: '%1', isAgent: false }]))).toBe(false);
  });
  it('pin, unpin and adopt eligibility', () => {
    const managed = view('/p', '/w');
    const other = view('/p');
    const pinned = { ...other, pinned: true };
    expect(canPin(managed)).toBe(false);
    expect(canPin(pinned)).toBe(false);
    expect(canPin(other)).toBe(true);
    expect(canUnpin(pinned)).toBe(true);
    expect(canUnpin(other)).toBe(false);
    expect(canAdopt(managed)).toBe(false);
    expect(canAdopt(other)).toBe(true);
  });
});
