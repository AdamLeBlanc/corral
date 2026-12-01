import * as vscode from 'vscode';
import type { TmuxClient } from '../tmux/client';
import type { TmuxSession } from '../tmux/types';
import { TERMINAL_PREFIX as PREFIX, matchAdoptions } from './adoption';
import { nextViewName } from './viewName';

interface Entry {
  /** The session the terminal represents (for view terminals, the session it was grouped from). */
  sessionId: string;
  /** Set for grouped view sessions we own and must kill when the terminal closes. */
  viewId?: string;
}

export class TerminalManager implements vscode.Disposable {
  private readonly entries = new Map<vscode.Terminal, Entry>();
  /** Surviving `tmux: ` terminals already checked against a snapshot, so stale ones don't trigger repeat calls. */
  private readonly examined = new WeakSet<vscode.Terminal>();
  private readonly focusEmitter = new vscode.EventEmitter<string>();
  readonly onDidFocusSession = this.focusEmitter.event;
  private readonly disposables: vscode.Disposable[] = [this.focusEmitter];
  /** Session last reported through onDidFocusSession, so it fires once per watching episode. */
  private lastWatched: string | null = null;

  constructor(
    private readonly tmux: TmuxClient,
    private readonly tmuxPath: string,
  ) {
    this.disposables.push(
      vscode.window.onDidCloseTerminal((t) => this.onClosed(t)),
      vscode.window.onDidChangeActiveTerminal(() => this.updateFocus()),
      vscode.window.tabGroups.onDidChangeTabs(() => this.updateFocus()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.updateFocus()),
      vscode.window.onDidChangeWindowState(() => this.updateFocus()),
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
    await vscode.commands.executeCommand('setContext', 'corral.prefixIsCtrlB', isCtrlB);
  }

  private setFocusedKey(value: boolean): void {
    void vscode.commands.executeCommand('setContext', 'corral.tmuxTerminalFocused', value);
  }

  /**
   * Re-adopts terminals that survived a window reload (named `tmux: <name>`), matching live sessions
   * by name. Idempotent, and cheap when there is nothing to adopt, so it can run on every refresh.
   */
  async adopt(): Promise<void> {
    const candidates = vscode.window.terminals.filter(
      (t) => t.name.startsWith(PREFIX) && !this.entries.has(t) && !this.examined.has(t),
    );
    if (candidates.length === 0) return;
    let sessions: TmuxSession[];
    try {
      sessions = (await this.tmux.snapshot()).sessions;
    } catch {
      return; // not marked examined: retry on the next refresh
    }
    for (const t of candidates) {
      this.examined.add(t);
      if (this.entries.has(t)) continue;
      const match = matchAdoptions([t.name], sessions)[0];
      if (match) this.entries.set(t, { sessionId: match.sessionId, viewId: match.viewId });
    }
    this.updateFocus();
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
    // A terminal that survived a reload may not have been adopted yet (adoption is async).
    const survivor = vscode.window.terminals.find((x) => x.name === PREFIX + s.name && !this.entries.has(x));
    if (survivor) {
      this.entries.set(survivor, { sessionId: s.id });
      this.updateFocus();
      survivor.show();
      return survivor;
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
      // tmux refuses to attach inside another tmux client; the VS Code server may have been started in one.
      env: { TMUX: null },
      location: vscode.TerminalLocation.Editor,
      isTransient: true,
    });
  }

  /** Session of the most recently focused tmux terminal (a command-target fallback, not proof it is on screen). */
  focusedSessionId(): string | null {
    const t = vscode.window.activeTerminal;
    return (t && this.entries.get(t)?.sessionId) || null;
  }

  /** Session whose terminal is the active terminal and also the active tab of the active editor group. */
  visibleSessionId(): string | null {
    const t = vscode.window.activeTerminal;
    const entry = t && this.entries.get(t);
    if (!entry) return null;
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    return tab?.input instanceof vscode.TabInputTerminal && tab.label === t.name ? entry.sessionId : null;
  }

  /** Session the user is watching: its terminal is visible and the window has focus. */
  watchedSessionId(): string | null {
    return vscode.window.state.focused ? this.visibleSessionId() : null;
  }

  private updateFocus(): void {
    const active = vscode.window.activeTerminal;
    this.setFocusedKey(active !== undefined && this.entries.has(active));
    const watched = this.watchedSessionId();
    if (watched !== null && watched !== this.lastWatched) this.focusEmitter.fire(watched);
    this.lastWatched = watched;
  }

  private onClosed(t: vscode.Terminal): void {
    const entry = this.entries.get(t);
    if (!entry) return;
    this.entries.delete(t);
    // Only grouped view sessions are ever killed; real sessions outlive their terminals.
    if (entry.viewId) void this.tmux.killSession(entry.viewId).catch(() => undefined);
    // Closing the active terminal may not emit onDidChangeActiveTerminal, so recompute the focus key here.
    this.updateFocus();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    this.entries.clear();
  }
}
