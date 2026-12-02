import { describe, expect, it } from 'vitest';
import {
  PANE_FORMAT,
  SEP,
  SESSION_FORMAT,
  WINDOW_FORMAT,
  parsePanes,
  parseSessions,
  parseWindows,
} from '../../../src/tmux/format';

const sessionLine = (managed: string, view = '', hooks = '') =>
  ['$3', 'my.repo:feat x', '/tmp/a b', '1', '1733000000', managed, 'uuid-1', 'claude', '/w', '/r', 'feat/x', 'main', hooks, view].join(SEP);

describe('SEP', () => {
  it('is TAB (tmux 3.4+ escapes U+001F as \\037 in format output)', () => {
    expect(SEP).toBe('\t');
    expect(SEP).not.toBe('\u001f');
    for (const fmt of [SESSION_FORMAT, WINDOW_FORMAT, PANE_FORMAT]) {
      expect(fmt).toContain('\t');
      expect(fmt).not.toContain('\u001f');
    }
  });
});

describe('parseSessions', () => {
  it('parses a managed session with tags', () => {
    expect(parseSessions(sessionLine('1'))).toEqual([
      {
        id: '$3',
        name: 'my.repo:feat x',
        path: '/tmp/a b',
        attached: 1,
        activity: 1733000000,
        isView: false,
        tags: { id: 'uuid-1', provider: 'claude', worktree: '/w', repo: '/r', branch: 'feat/x', base: 'main' },
      },
    ]);
  });

  it('parses the hooks tag', () => {
    expect(parseSessions(sessionLine('1', '', 'claude-settings'))[0].tags?.hooks).toBe('claude-settings');
  });

  it('gives null tags when not managed', () => {
    expect(parseSessions(sessionLine(''))[0].tags).toBeNull();
  });

  it('flags view sessions', () => {
    expect(parseSessions(sessionLine('1', '1'))[0].isView).toBe(true);
  });

  it('returns [] for empty output', () => {
    expect(parseSessions('')).toEqual([]);
    expect(parseSessions('\n')).toEqual([]);
  });
});

describe('parseWindows', () => {
  it('parses a window line', () => {
    const line = ['$1', '@2', '3', 'editor', '1', '0', '1733000123'].join(SEP);
    expect(parseWindows(line)).toEqual([
      { sessionId: '$1', id: '@2', index: 3, name: 'editor', active: true, bell: false, activity: 1733000123 },
    ]);
  });

  it('returns [] for empty output', () => {
    expect(parseWindows('')).toEqual([]);
  });
});

describe('parsePanes', () => {
  const paneLine = (dead: string, status: string) =>
    ['$1', '@2', '%5', '0', '1', 'claude', '/w', dead, status, '1', '1'].join(SEP);

  it('maps dead pane with status', () => {
    expect(parsePanes(paneLine('1', '2'))).toEqual([
      {
        sessionId: '$1', windowId: '@2', id: '%5', index: 0, active: true,
        currentCommand: 'claude', currentPath: '/w', dead: true, deadStatus: 2, zoomed: true, isAgent: true,
      },
    ]);
  });

  it('maps empty status to null and live pane', () => {
    const [p] = parsePanes(paneLine('0', ''));
    expect(p.dead).toBe(false);
    expect(p.deadStatus).toBeNull();
  });

  it('isAgent is false when tag is not 1', () => {
    const line = ['$1', '@2', '%5', '0', '1', 'bash', '/w', '0', '', '0', ''].join(SEP);
    expect(parsePanes(line)[0].isAgent).toBe(false);
  });

  it('returns [] for empty output', () => {
    expect(parsePanes('')).toEqual([]);
  });
});
