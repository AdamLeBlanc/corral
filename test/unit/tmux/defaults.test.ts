import { describe, expect, it } from 'vitest';
import { DEFAULT_TMUX_LINES, parseDefaultLine } from '../../../src/tmux/defaults';

describe('parseDefaultLine', () => {
  it('parses server options with -s and quoted append', () => {
    expect(parseDefaultLine('set -sg escape-time 10')).toEqual({ scope: 'server', name: 'escape-time', value: '10', append: false });
    expect(parseDefaultLine("set -as terminal-features ',xterm*:RGB'")).toEqual({
      scope: 'server', name: 'terminal-features', value: ',xterm*:RGB', append: true,
    });
  });
  it('classifies known server names', () => {
    expect(parseDefaultLine('set -g set-clipboard on')?.scope).toBe('server');
    expect(parseDefaultLine('set -g focus-events on')?.scope).toBe('server');
    expect(parseDefaultLine("set -ga command-alias 'sp=split-window'")?.scope).toBe('server');
    expect(parseDefaultLine("set -a user-keys '\\e[1;5I'")?.scope).toBe('server');
  });
  it('classifies window options', () => {
    expect(parseDefaultLine('setw -g aggressive-resize on')?.scope).toBe('window');
    expect(parseDefaultLine('set -g pane-border-status top')?.scope).toBe('window');
    expect(parseDefaultLine('set -g monitor-bell on')?.scope).toBe('window');
    expect(parseDefaultLine('set -wg mode-keys vi')?.scope).toBe('window');
  });
  it('strips quotes and keeps inner spaces', () => {
    expect(parseDefaultLine("set -g status-right '#S  %H:%M'")).toEqual({
      scope: 'session', name: 'status-right', value: '#S  %H:%M', append: false,
    });
    expect(parseDefaultLine('set -g default-terminal "tmux-256color"')?.value).toBe('tmux-256color');
  });
  it('returns null for blanks and comments', () => {
    expect(parseDefaultLine('')).toBeNull();
    expect(parseDefaultLine('# comment')).toBeNull();
  });
  it('parses every default line', () => {
    expect(DEFAULT_TMUX_LINES).toHaveLength(16);
    for (const l of DEFAULT_TMUX_LINES) expect(parseDefaultLine(l)).not.toBeNull();
  });
});
