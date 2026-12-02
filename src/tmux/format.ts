import type { TmuxPane, TmuxSession, TmuxWindow } from './types';

/**
 * Field separator for tmux -F format strings.
 *
 * U+001F (unit separator) looks ideal, but tmux 3.4+ escapes every control byte
 * below 0x20 except TAB as a literal `\NNN` octal sequence in format output, so
 * a US delimiter arrives as the four characters `\037` and parsing breaks. Older
 * tmux under a non-UTF-8 locale (e.g. LANG=C) does the same. TAB is preserved
 * verbatim; TmuxClient always passes `-u` so a C locale does not rewrite it to `_`.
 */
export const SEP = '\t';

const fmt = (fields: string[]): string => fields.map((f) => `#{${f}}`).join(SEP);

export const SESSION_FORMAT = fmt([
  'session_id',
  'session_name',
  'session_path',
  'session_attached',
  'session_activity',
  '@corral_managed',
  '@corral_id',
  '@corral_provider',
  '@corral_worktree',
  '@corral_repo',
  '@corral_branch',
  '@corral_base',
  '@corral_hooks',
  '@corral_view',
]);

export const WINDOW_FORMAT = fmt([
  'session_id',
  'window_id',
  'window_index',
  'window_name',
  'window_active',
  'window_bell_flag',
  'window_activity',
]);

export const PANE_FORMAT = fmt([
  'session_id',
  'window_id',
  'pane_id',
  'pane_index',
  'pane_active',
  'pane_current_command',
  'pane_current_path',
  'pane_dead',
  'pane_dead_status',
  'window_zoomed_flag',
  '@corral_agent',
]);

function rows(out: string): string[][] {
  return out
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => line.split(SEP));
}

export function parseSessions(out: string): TmuxSession[] {
  return rows(out).map((f) => ({
    id: f[0],
    name: f[1],
    path: f[2],
    attached: Number(f[3]),
    activity: Number(f[4]),
    tags:
      f[5] === '1'
        ? { id: f[6], provider: f[7], worktree: f[8], repo: f[9], branch: f[10], base: f[11], ...(f[12] ? { hooks: f[12] } : {}) }
        : null,
    isView: f[13] === '1',
  }));
}

export function parseWindows(out: string): TmuxWindow[] {
  return rows(out).map((f) => ({
    sessionId: f[0],
    id: f[1],
    index: Number(f[2]),
    name: f[3],
    active: f[4] === '1',
    bell: f[5] === '1',
    activity: Number(f[6]),
  }));
}

export function parsePanes(out: string): TmuxPane[] {
  return rows(out).map((f) => ({
    sessionId: f[0],
    windowId: f[1],
    id: f[2],
    index: Number(f[3]),
    active: f[4] === '1',
    currentCommand: f[5],
    currentPath: f[6],
    dead: f[7] === '1',
    deadStatus: f[8] === '' ? null : Number(f[8]),
    zoomed: f[9] === '1',
    isAgent: f[10] === '1',
  }));
}
