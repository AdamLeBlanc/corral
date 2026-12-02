import { execFile } from 'node:child_process';
import { PANE_FORMAT, SESSION_FORMAT, WINDOW_FORMAT, parsePanes, parseSessions, parseWindows } from './format';
import type { CorralTags, TmuxSnapshot } from './types';

export type OptionScope = 'server' | 'global' | 'session' | 'window' | 'pane';

/**
 * tmux 3.2a rewrites '.' and ':' in session names; do it ourselves so names stay predictable.
 * Backslashes go too: tmux 3.4+ escapes our field separator as the text `\037`, so a name
 * holding that text would split a listed row.
 */
export function sanitizeSessionName(raw: string): string {
  return raw.replace(/[.:\\]/g, '-').trim().replace(/\s+/g, '-');
}

function scopeArgs(scope: OptionScope, target: string | undefined): string[] {
  if (scope === 'server') return ['-s'];
  if (scope === 'global') return ['-g'];
  // Without -t tmux falls back to "the current session", which is whatever it guesses.
  if (!target) throw new Error(`tmux ${scope} option needs a target`);
  switch (scope) {
    case 'session':
      return ['-t', target];
    case 'window':
      return ['-w', '-t', target];
    case 'pane':
      return ['-p', '-t', target];
  }
}

export class TmuxError extends Error {
  constructor(
    message: string,
    public readonly stderr: string,
  ) {
    super(message);
    this.name = 'TmuxError';
  }
}

export class TmuxNotFoundError extends Error {
  constructor(tmuxPath: string) {
    super(`tmux executable not found: ${tmuxPath}`);
    this.name = 'TmuxNotFoundError';
  }
}

export interface TmuxClientOptions {
  tmuxPath?: string;
  socketName?: string;
  configFile?: string;
}

const NO_SERVER = /no server running|error connecting/;

export class TmuxClient {
  private readonly tmuxPath: string;
  private readonly prefixArgs: string[];

  constructor(opts: TmuxClientOptions = {}) {
    this.tmuxPath = opts.tmuxPath ?? 'tmux';
    this.prefixArgs = [
      // Without a UTF-8 locale (common for a VS Code remote server) tmux 3.4 prints non-ASCII
      // as '_', so worktree paths with accents would not match. -u forces UTF-8 output.
      '-u',
      ...(opts.socketName ? ['-L', opts.socketName] : []),
      ...(opts.configFile ? ['-f', opts.configFile] : []),
    ];
  }

  run(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(
        this.tmuxPath,
        [...this.prefixArgs, ...args],
        { maxBuffer: 16 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (!err) {
            resolve(stdout);
          } else if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            reject(new TmuxNotFoundError(this.tmuxPath));
          } else {
            reject(new TmuxError(`tmux ${args[0] ?? ''} failed: ${stderr.trim() || err.message}`, stderr));
          }
        },
      );
    });
  }

  async isServerRunning(): Promise<boolean> {
    try {
      await this.run(['list-sessions', '-F', '#{session_id}']);
      return true;
    } catch (e) {
      if (e instanceof TmuxError && NO_SERVER.test(e.stderr)) return false;
      throw e;
    }
  }

  private async runId(args: string[]): Promise<string> {
    return (await this.run(args)).trim();
  }

  newSession(o: { name: string; cwd: string; env: Record<string, string>; windowName?: string }): Promise<string> {
    return this.runId([
      'new-session', '-d', '-P', '-F', '#{session_id}',
      '-s', o.name, '-c', o.cwd,
      ...(o.windowName ? ['-n', o.windowName] : []),
      ...Object.entries(o.env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    ]);
  }

  newWindow(o: { target: string; cwd: string; name?: string; command?: string[]; detached?: boolean }): Promise<string> {
    return this.runId([
      'new-window', ...(o.detached ? ['-d'] : []), '-P', '-F', '#{window_id}',
      '-t', `${o.target}:`, '-c', o.cwd,
      ...(o.name ? ['-n', o.name] : []),
      ...(o.command ?? []),
    ]);
  }

  splitPane(o: { target: string; direction: 'horizontal' | 'vertical'; cwd: string; command?: string[] }): Promise<string> {
    return this.runId([
      'split-window', o.direction === 'horizontal' ? '-h' : '-v', '-P', '-F', '#{pane_id}',
      '-t', o.target, '-c', o.cwd,
      ...(o.command ?? []),
    ]);
  }

  async killSession(target: string): Promise<void> {
    await this.run(['kill-session', '-t', target]);
  }

  async killWindow(target: string): Promise<void> {
    await this.run(['kill-window', '-t', target]);
  }

  async killPane(target: string): Promise<void> {
    await this.run(['kill-pane', '-t', target]);
  }

  async renameSession(target: string, name: string): Promise<void> {
    await this.run(['rename-session', '-t', target, name]);
  }

  async renameWindow(target: string, name: string): Promise<void> {
    await this.run(['rename-window', '-t', target, name]);
  }

  async selectWindow(target: string): Promise<void> {
    await this.run(['select-window', '-t', target]);
  }

  async selectPane(target: string): Promise<void> {
    await this.run(['select-pane', '-t', target]);
  }

  async toggleZoom(target: string): Promise<void> {
    await this.run(['resize-pane', '-Z', '-t', target]);
  }

  async setOption(o: { scope: OptionScope; target?: string; name: string; value: string; append?: boolean }): Promise<void> {
    await this.run(['set-option', ...(o.append ? ['-a'] : []), ...scopeArgs(o.scope, o.target), o.name, o.value]);
  }

  /** Sets the option only if it is unset, atomically in the tmux server. Returns false if it was already set. */
  async claimOption(o: { scope: OptionScope; target?: string; name: string; value: string }): Promise<boolean> {
    try {
      await this.run(['set-option', '-o', ...scopeArgs(o.scope, o.target), o.name, o.value]);
      return true;
    } catch (e) {
      if (e instanceof TmuxError && /already set/.test(e.stderr)) return false;
      throw e;
    }
  }

  async unsetOption(scope: OptionScope, target: string | undefined, name: string): Promise<void> {
    await this.run(['set-option', '-u', ...scopeArgs(scope, target), name]);
  }

  async getOption(scope: OptionScope, target: string | undefined, name: string): Promise<string | null> {
    const out = await this.run(['show-options', '-qv', ...scopeArgs(scope, target), name]);
    // tmux prints nothing for an unset option and a bare newline for one set to ''.
    return out === '' ? null : out.replace(/\n$/, '');
  }

  async setHook(sessionTarget: string, hookName: string, command: string): Promise<void> {
    await this.run(['set-hook', '-t', sessionTarget, hookName, command]);
  }

  async setTags(sessionTarget: string, tags: CorralTags): Promise<void> {
    const entries: Array<[string, string]> = [
      ['@corral_id', tags.id],
      ['@corral_provider', tags.provider],
      ['@corral_worktree', tags.worktree],
      ['@corral_repo', tags.repo],
      ['@corral_branch', tags.branch],
      ['@corral_base', tags.base],
      ...(tags.hooks ? [['@corral_hooks', tags.hooks] as [string, string]] : []),
      ['@corral_managed', '1'],
    ];
    // One invocation so a concurrent snapshot never sees a half-tagged session; @corral_managed goes last.
    await this.run(
      entries.flatMap(([name, value], i) => [
        ...(i > 0 ? [';'] : []),
        'set-option', '-t', sessionTarget, name, value,
      ]),
    );
  }

  capturePane(target: string, lines: number): Promise<string> {
    return this.run(['capture-pane', '-p', '-t', target, '-S', `-${lines}`]);
  }

  async respawnPane(target: string, command: string[]): Promise<void> {
    await this.run(['respawn-pane', '-k', '-t', target, ...command]);
  }

  async newGroupedSession(o: { groupTarget: string; name: string }): Promise<string> {
    // Single invocation so the view is never visible untagged. The id doesn't exist yet inside the
    // chain, so the tag targets the new session by name. tmux already tries an exact name before a prefix, so
    // '=' only rules out a prefix match for good. '=name' fails on 3.2a, '=name:' works. Callers pass sanitized names.
    return this.runId([
      'new-session', '-d', '-P', '-F', '#{session_id}', '-t', o.groupTarget, '-s', o.name,
      ';',
      'set-option', '-t', `=${o.name}:`, '@corral_view', '1',
    ]);
  }

  async snapshot(): Promise<TmuxSnapshot> {
    try {
      const [sessions, windows, panes] = await Promise.all([
        this.run(['list-sessions', '-F', SESSION_FORMAT]),
        this.run(['list-windows', '-a', '-F', WINDOW_FORMAT]),
        this.run(['list-panes', '-a', '-F', PANE_FORMAT]),
      ]);
      return {
        serverRunning: true,
        sessions: parseSessions(sessions),
        windows: parseWindows(windows),
        panes: parsePanes(panes),
      };
    } catch (e) {
      if (e instanceof TmuxError && NO_SERVER.test(e.stderr)) {
        return { serverRunning: false, sessions: [], windows: [], panes: [] };
      }
      throw e;
    }
  }
}
