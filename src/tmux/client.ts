import { execFile } from 'node:child_process';
import { PANE_FORMAT, SESSION_FORMAT, WINDOW_FORMAT, parsePanes, parseSessions, parseWindows } from './format';
import type { TmuxSnapshot } from './types';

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
