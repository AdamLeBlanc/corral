import type { TmuxClient } from './client';

export const DEFAULT_TMUX_LINES: string[] = [
  'set -g mouse on',
  'set -g history-limit 100000',
  'set -g base-index 1',
  'set -g renumber-windows on',
  'set -sg escape-time 10',
  'set -g default-terminal "tmux-256color"',
  "set -g status-right '#S  %H:%M'",
  'set -g set-clipboard on',
  'set -s extended-keys on',
  "set -as terminal-features ',xterm*:extkeys'",
  "set -as terminal-features ',xterm*:RGB'",
  'set -g focus-events on',
  'setw -g aggressive-resize on',
  'set -g pane-border-status top',
  "set -g pane-border-format ' #P #{pane_current_command} '",
  'setw -g monitor-bell on',
];

export type ParsedOption = {
  scope: 'server' | 'session' | 'window';
  name: string;
  value: string;
  append: boolean;
};

const SERVER_OPTIONS = new Set([
  'escape-time', 'extended-keys', 'terminal-features', 'terminal-overrides', 'set-clipboard',
  'focus-events', 'buffer-limit', 'exit-empty', 'history-file',
]);
const WINDOW_OPTIONS = new Set([
  'aggressive-resize', 'pane-border-status', 'pane-border-format', 'monitor-bell',
  'monitor-activity', 'monitor-silence', 'remain-on-exit', 'mode-keys',
]);
const SET_COMMANDS = new Set(['set', 'set-option']);
const SETW_COMMANDS = new Set(['setw', 'set-window-option']);

/** Minimal shell-like split: whitespace separates tokens; single and double quotes group and are stripped. */
function tokenize(line: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let started = false;
  let quote: '"' | "'" | null = null;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) tokens.push(cur);
      cur = '';
      started = false;
    } else {
      cur += ch;
      started = true;
    }
  }
  if (started) tokens.push(cur);
  return tokens;
}

export function parseDefaultLine(line: string): ParsedOption | null {
  const trimmed = line.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return null;
  const tokens = tokenize(trimmed);
  const cmd = tokens[0];
  const isSetw = SETW_COMMANDS.has(cmd);
  if (!isSetw && !SET_COMMANDS.has(cmd)) return null;

  let i = 1;
  let flags = '';
  while (i < tokens.length && /^-[A-Za-z]+$/.test(tokens[i])) flags += tokens[i++].slice(1);
  const name = tokens[i];
  if (!name || i + 1 >= tokens.length) return null;
  const value = tokens.slice(i + 1).join(' ');

  let scope: ParsedOption['scope'];
  if (flags.includes('s') || SERVER_OPTIONS.has(name)) scope = 'server';
  else if (isSetw || flags.includes('w') || WINDOW_OPTIONS.has(name)) scope = 'window';
  else scope = 'session';
  return { scope, name, value, append: flags.includes('a') };
}

export async function applyServerDefaults(c: TmuxClient, opts: ParsedOption[]): Promise<void> {
  if ((await c.getOption('global', undefined, '@corral_server_init')) !== null) return;
  for (const o of opts.filter((x) => x.scope === 'server')) {
    // Appends aren't idempotent: skip entries already there, so a retry after a mid-way failure
    // (no init flag yet) doesn't add them twice. Array options read back one entry per line.
    if (o.append) {
      const current = ((await c.getOption('server', undefined, o.name)) ?? '').split('\n');
      if (current.includes(o.value.replace(/^,/, ''))) continue;
    }
    await c.setOption({ scope: 'server', name: o.name, value: o.value, append: o.append });
  }
  await c.setOption({ scope: 'global', name: '@corral_server_init', value: '1' });
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

function windowOptionCommand(o: ParsedOption): string {
  return `set -w ${o.append ? '-a ' : ''}${o.name} ${shellQuote(o.value)}`;
}

export async function applySessionDefaults(c: TmuxClient, sessionId: string, opts: ParsedOption[]): Promise<void> {
  for (const o of opts.filter((x) => x.scope === 'session')) {
    await c.setOption({ scope: 'session', target: sessionId, name: o.name, value: o.value, append: o.append });
  }
  const windowOpts = opts.filter((x) => x.scope === 'window');
  if (windowOpts.length > 0) {
    // Windows created later (user-made) get the window defaults via the hook.
    await c.setHook(sessionId, 'after-new-window', windowOpts.map(windowOptionCommand).join(' ; '));
  }
}

export async function createSessionWithAgentWindow(
  c: TmuxClient,
  o: { name: string; cwd: string; env: Record<string, string>; agentCommand: string[]; defaults: ParsedOption[] },
): Promise<{ sessionId: string; windowId: string; paneId: string }> {
  // A throwaway first window lets base-index/history-limit apply before the agent window exists.
  const sessionId = await c.newSession({ name: o.name, cwd: o.cwd, env: o.env, windowName: '__corral_init' });
  try {
    // After newSession: server options can't be read or set while no server is running (first session).
    await applyServerDefaults(c, o.defaults);
    const initWindowId = (await c.run(['display-message', '-p', '-t', sessionId, '#{window_id}'])).trim();
    await applySessionDefaults(c, sessionId, o.defaults);
    // Start with a long-lived placeholder so remain-on-exit/@corral_agent are in place before the agent can exit.
    const windowId = await c.newWindow({ target: sessionId, cwd: o.cwd, command: ['sh', '-c', 'sleep 1000000'] });
    // The hook only covers windows created after it was installed; the agent window is set directly because
    // the hook's effect on it isn't relied upon (and options must be in place before the respawn).
    for (const w of o.defaults.filter((x) => x.scope === 'window')) {
      await c.setOption({ scope: 'window', target: windowId, name: w.name, value: w.value, append: w.append });
    }
    await c.killWindow(initWindowId);
    const paneId = (await c.run(['display-message', '-p', '-t', windowId, '#{pane_id}'])).trim();
    await c.setOption({ scope: 'pane', target: paneId, name: 'remain-on-exit', value: 'on' });
    await c.setOption({ scope: 'pane', target: paneId, name: '@corral_agent', value: '1' });
    await c.respawnPane(paneId, o.agentCommand);
    return { sessionId, windowId, paneId };
  } catch (e) {
    await c.killSession(sessionId).catch(() => undefined);
    throw e;
  }
}
