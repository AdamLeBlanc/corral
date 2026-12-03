import type { TmuxPane, TmuxSession, TmuxWindow } from './types';

export const SEP = '\u001f';

const fmt = (fields: string[]): string => fields.map((f) => `#{${f}}`).join(SEP);

const SESSION_FIELD_NAMES = [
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
];
export const SESSION_FORMAT = fmt(SESSION_FIELD_NAMES);
const SESSION_FIELDS = SESSION_FIELD_NAMES.length;

const WINDOW_FIELD_NAMES = [
  'session_id',
  'window_id',
  'window_index',
  'window_name',
  'window_active',
  'window_bell_flag',
  'window_activity',
];
export const WINDOW_FORMAT = fmt(WINDOW_FIELD_NAMES);
const WINDOW_FIELDS = WINDOW_FIELD_NAMES.length;

const PANE_FIELD_NAMES = [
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
];
export const PANE_FORMAT = fmt(PANE_FIELD_NAMES);
const PANE_FIELDS = PANE_FIELD_NAMES.length;

/**
 * tmux 3.4+ escapes control characters in command output (vis(3), C-style/octal), so SEP
 * arrives as the four characters `\037` rather than the byte. Backslashes are not escaped,
 * so nothing else is decoded: a field holding a literal `\t` may be a real path.
 */
const ESCAPED_SEP = '\\037';

const warned = new Set<string>();

/**
 * Splits tmux output into rows of `count` fields. tmux prints a newline in a path or option value
 * as a raw newline, which splits one record across lines. A row with the wrong field count is
 * dropped (and logged once), so one odd path only costs its own row.
 */
function rows(out: string, count: number): string[][] {
  const result: string[][] = [];
  for (const line of out.split('\n')) {
    if (line.length === 0) continue;
    const fields = line.split(line.includes(SEP) ? SEP : ESCAPED_SEP);
    if (fields.length === count) {
      result.push(fields);
    } else if (!warned.has(line) && warned.size < 100) {
      warned.add(line);
      console.warn(`Corral: ignoring tmux row with ${fields.length} fields, expected ${count} (a control character in a path?): ${JSON.stringify(line)}`);
    }
  }
  return result;
}

export function parseSessions(out: string): TmuxSession[] {
  return rows(out, SESSION_FIELDS).map((f) => ({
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
  return rows(out, WINDOW_FIELDS).map((f) => ({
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
  return rows(out, PANE_FIELDS).map((f) => ({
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
