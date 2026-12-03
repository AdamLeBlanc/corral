import { describe, expect, it } from 'vitest';
import { SEP, parsePanes, parseSessions, parseWindows } from '../../../src/tmux/format';

const sessionLine = (managed: string, view = '', hooks = '') =>
  ['$3', 'my.repo:feat x', '/tmp/a b', '1', '1733000000', managed, 'uuid-1', 'claude', '/w', '/r', 'feat/x', 'main', hooks, view].join(SEP);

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

describe('tmux 3.4+ escaped separator', () => {
  const escaped = (line: string) => line.split(SEP).join('\\037');

  it('splits sessions on the escaped separator', () => {
    const [s] = parseSessions(escaped(sessionLine('1')));
    expect(s.id).toBe('$3');
    expect(s.path).toBe('/tmp/a b');
    expect(s.tags?.branch).toBe('feat/x');
    expect(s.isView).toBe(false);
  });

  it('splits windows and panes on the escaped separator', () => {
    expect(parseWindows(escaped(['$0', '@1', '0', 'bash', '1', '0', '5'].join(SEP)))[0].id).toBe('@1');
    expect(parsePanes(escaped(['$0', '@1', '%2', '0', '1', 'zsh', '/p', '0', '', '0', '1'].join(SEP)))[0]).toMatchObject({
      id: '%2',
      currentPath: '/p',
      isAgent: true,
    });
  });

  it('leaves other backslashes alone', () => {
    const [s] = parseSessions(escaped(['$1', 'a\\tb', '/tmp/back\\to', '0', '1', '', '', '', '', '', '', '', '', ''].join(SEP)));
    expect(s.name).toBe('a\\tb');
    expect(s.path).toBe('/tmp/back\\to');
  });
});

describe('control characters in paths', () => {
  const paneLine = (path: string, id: string) => ['$0', '@1', id, '0', '1', 'zsh', path, '0', '', '0', '1'].join(SEP);

  it('keeps a TAB inside a path in its own field', () => {
    const [s] = parseSessions(sessionLine('1').replace('/tmp/a b', '/tmp/a\tb'));
    expect(s.path).toBe('/tmp/a\tb');
    expect(s.tags?.id).toBe('uuid-1');
  });

  it('drops a pane row whose path holds a newline and keeps the others', () => {
    const out = [paneLine('/p1', '%1'), paneLine('/tmp/c\nd', '%2'), paneLine('/p3', '%3')].join('\n');
    expect(parsePanes(out).map((p) => p.id)).toEqual(['%1', '%3']);
  });

  it('drops a session row whose tag holds a newline and keeps the others', () => {
    const bad = sessionLine('1').replace('/w', '/w\nx');
    const out = [sessionLine('1'), bad, sessionLine('')].join('\n');
    expect(parseSessions(out)).toHaveLength(2);
  });

  it('drops a window row with the wrong field count', () => {
    const good = ['$0', '@1', '0', 'bash', '1', '0', '5'].join(SEP);
    expect(parseWindows([good, 'bad\nname' + SEP + '1'].join('\n'))).toHaveLength(1);
  });
});
