import * as vscode from 'vscode';
import type { TmuxClient } from '../tmux/client';
import type { TmuxSession } from '../tmux/types';
import { nextViewName } from './viewName';

const PREFIX = 'tmux: ';

interface Entry {
  /** The session the terminal represents (for view terminals, the session it was grouped from). */
  sessionId: string;
  /** Set for grouped view sessions we own and must kill when the terminal closes. */
  viewId?: string;
}

export class TerminalManager implements vscode.Disposable {
  private readonly entries = new Map<vscode.Terminal, Entry>();
  private readonly focusEmitter = new vscode.EventEmitter<string>();
  readonly onDidFocusSession = this.focusEmitter.event;
  private readonly disposables: vscode.Disposable[] = [this.focusEmitter];

  constructor(
    private readonly tmux: TmuxClient,
    private readonly tmuxPath: string,
  ) {
    this.disposables.push(
      vscode.window.onDidCloseTerminal((t) => this.onClosed(t)),
      vscode.window.onDidChangeActiveTerminal((t) => this.onActive(t)),
    );
    void this.initPrefixKey();
    this.setFocusedKey(false);
  }

  private async initPrefixKey(): Promise<void> {
    let isCtrlB = true;
    try {
      isCtrlB = ((await this.tmux.getOption('global', undefined, 'prefix')) ?? 'C-b') === 'C-b';
    } catch {
      // no server: tmux's default prefix is C-b
    }
    await vscode.commands.executeCommand('setContext', 'agentTmux.prefixIsCtrlB', isCtrlB);
  }

  private setFocusedKey(value: boolean): void {
    void vscode.commands.executeCommand('setContext', 'agentTmux.tmuxTerminalFocused', value);
  }

  /**
   * Re-adopts terminals that survived a window reload (named `tmux: <name>`), matching live sessions
   * by name. Idempotent, and cheap when there is nothing to adopt, so it can run on every refresh.
   */
  async adopt(): Promise<void> {
    const candidates = vscode.window.terminals.filter((t) => t.name.startsWith(PREFIX) && !this.entries.has(t));
    if (candidates.length === 0) return;
    let sessions: TmuxSession[];
    try {
      sessions = (await this.tmux.snapshot()).sessions;
    } catch {
      return;
    }
    for (const t of candidates) {
      if (this.entries.has(t)) continue;
      const name = t.name.slice(PREFIX.length);
      const s = sessions.find((x) => x.name === name);
      if (!s) continue;
      if (s.isView) {
        const base = sessions.find((x) => !x.isView && x.name === name.replace(/-view-\d+$/, ''));
        if (base) this.entries.set(t, { sessionId: base.id, viewId: s.id });
      } else {
        this.entries.set(t, { sessionId: s.id });
      }
    }
    this.onActive(vscode.window.activeTerminal);
  }

  private findPlain(sessionId: string): vscode.Terminal | undefined {
    for (const [t, e] of this.entries) if (e.sessionId === sessionId && !e.viewId) return t;
    return undefined;
  }

  openSession(s: TmuxSession): vscode.Terminal {
    const existing = this.findPlain(s.id);
    if (existing) {
      existing.show();
      return existing;
    }
    const t = this.createTerminal(s.name, s.id);
    this.entries.set(t, { sessionId: s.id });
    t.show();
    return t;
  }

  async openWindowInOwnTerminal(s: TmuxSession, windowId: string): Promise<vscode.Terminal> {
    const existing = (await this.tmux.snapshot()).sessions.map((x) => x.name);
    const name = nextViewName(existing, s.name);
    const viewId = await this.tmux.newGroupedSession({ groupTarget: s.id, name });
    try {
      // Window ids are valid targets inside grouped sessions, so no names or indexes are involved.
      await this.tmux.selectWindow(`${viewId}:${windowId}`);
      const t = this.createTerminal(name, viewId);
      this.entries.set(t, { sessionId: s.id, viewId });
      t.show();
      return t;
    } catch (e) {
      await this.tmux.killSession(viewId).catch(() => undefined);
      throw e;
    }
  }

  private createTerminal(name: string, targetId: string): vscode.Terminal {
    return vscode.window.createTerminal({
      name: PREFIX + name,
      shellPath: this.tmuxPath,
      shellArgs: ['attach', '-t', targetId],
      location: vscode.TerminalLocation.Editor,
      isTransient: true,
    });
  }

  focusedSessionId(): string | null {
    const t = vscode.window.activeTerminal;
    return (t && this.entries.get(t)?.sessionId) || null;
  }

  private onActive(t: vscode.Terminal | undefined): void {
    const entry = t && this.entries.get(t);
    this.setFocusedKey(!!entry);
    if (entry) this.focusEmitter.fire(entry.sessionId);
  }

  private onClosed(t: vscode.Terminal): void {
    const entry = this.entries.get(t);
    if (!entry) return;
    this.entries.delete(t);
    // Only grouped view sessions are ever killed; real sessions outlive their terminals.
    if (entry.viewId) void this.tmux.killSession(entry.viewId).catch(() => undefined);
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    this.entries.clear();
  }
}
