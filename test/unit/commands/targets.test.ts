import { describe, expect, it } from 'vitest';
import { adoptAgentPaneId, canAdopt, canPin, canUnpin, resolveCwdForNewShell, windowHasAgent } from '../../../src/commands/targets';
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

describe('adoptAgentPaneId', () => {
  const p = (id: string, active: boolean) => ({ id, active });
  const w = (index: number, panes: Array<{ id: string; active: boolean }>) => ({ id: `@${index}`, index, panes }) as unknown as WindowView;
  const withWindows = (windows: WindowView[]): SessionView => ({ ...view('/p'), windows });

  it('picks the active pane of the lowest-index window, whatever the list order', () => {
    expect(adoptAgentPaneId(withWindows([w(2, [p('%9', true)]), w(1, [p('%3', false), p('%4', true)])]))).toBe('%4');
  });
  it('falls back to the first pane when none is active', () => {
    expect(adoptAgentPaneId(withWindows([w(0, [p('%5', false), p('%6', false)])]))).toBe('%5');
  });
  it('null when the lowest-index window has no panes, or there are no windows', () => {
    expect(adoptAgentPaneId(withWindows([w(0, []), w(1, [p('%1', true)])]))).toBeNull();
    expect(adoptAgentPaneId(withWindows([]))).toBeNull();
  });
});
