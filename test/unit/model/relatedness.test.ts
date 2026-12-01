import { describe, expect, it } from 'vitest';
import { isInside, isRelated } from '../../../src/model/relatedness';
import type { TmuxPane, TmuxSession } from '../../../src/tmux/types';

const sess = (path: string, repo?: string): TmuxSession => ({
  id: '$1', name: 's', path, attached: 0, activity: 0, isView: false,
  tags: repo ? { id: 'x', provider: 'claude', worktree: repo, repo, branch: 'b', base: 'main' } : null,
});
const pane = (currentPath: string): TmuxPane => ({
  id: '%1', windowId: '@1', sessionId: '$1', index: 0, active: true, currentCommand: 'bash',
  currentPath, dead: false, deadStatus: null, zoomed: false, isAgent: false,
});

describe('isInside', () => {
  it('is segment safe', () => {
    expect(isInside('/a/b', '/a')).toBe(true);
    expect(isInside('/a', '/a')).toBe(true);
    expect(isInside('/ab', '/a')).toBe(false);
  });
});

describe('isRelated', () => {
  const roots = ['/work/repo'];
  it('pane cwd under a root', () => {
    expect(isRelated(sess('/elsewhere'), [pane('/work/repo/src')], roots)).toBe(true);
  });
  it('tags.repo or session path', () => {
    expect(isRelated(sess('/elsewhere', '/work/repo'), [], roots)).toBe(true);
    expect(isRelated(sess('/work/repo/x'), [], roots)).toBe(true);
  });
  it('unrelated', () => {
    expect(isRelated(sess('/elsewhere'), [pane('/tmp')], roots)).toBe(false);
  });
});
