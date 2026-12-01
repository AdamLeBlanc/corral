import { describe, expect, it } from 'vitest';
import { resolveCwdForNewShell } from '../../../src/commands/targets';
import type { SessionView } from '../../../src/model/types';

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
