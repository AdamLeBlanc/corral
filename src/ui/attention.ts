import * as vscode from 'vscode';
import { planAttention } from '../model/attention';
import { pickNextWaiting } from '../model/sessionsTree';
import type { AppModel, SessionView } from '../model/types';
import type { Refresher } from '../services/refresher';
import type { Settings } from '../settings';
import type { StatusStore } from '../state/status';
import type { TerminalManager } from '../terminals/terminals';

export interface AttentionDeps {
  refresher: Refresher;
  status: StatusStore;
  terminals: TerminalManager;
  treeView: vscode.TreeView<unknown>;
  settings: () => Settings;
}

/**
 * Badge, status-bar count, transition notifications and the next-waiting command.
 * Construct before `refresher.start()` so the first real model only seeds the seen-map.
 */
export class AttentionUi implements vscode.Disposable {
  private readonly statusBar: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];
  private seen: Map<string, number> | null = null;
  private lastOpenedId: string | null = null;

  constructor(private readonly deps: AttentionDeps) {
    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.statusBar.command = 'agentTmux.nextWaiting';
    this.disposables.push(
      this.statusBar,
      deps.refresher.onDidChange((m) => this.onModel(m)),
      deps.terminals.onDidFocusSession((id) => this.onFocus(id)),
      vscode.commands.registerCommand('agentTmux.nextWaiting', () => this.nextWaiting()),
    );
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  private onModel(m: AppModel): void {
    const n = m.waitingCount;
    const tooltip = `${n} ${n === 1 ? 'session' : 'sessions'} waiting on you`;
    this.deps.treeView.badge = n > 0 ? { value: n, tooltip } : undefined;
    if (n > 0) {
      this.statusBar.text = `$(bell) ${n}`;
      this.statusBar.tooltip = tooltip;
      this.statusBar.show();
    } else {
      this.statusBar.hide();
    }

    const settings = this.deps.settings();
    const plan = planAttention(m.sessions, this.seen, settings.includeUnrelated, m.tmuxAvailable && m.serverRunning);
    this.seen = plan.seen;
    for (const s of plan.notify) {
      if (this.deps.terminals.watchedSessionId() === s.session.id) void this.ackSession(s);
      else if (settings.notify) void this.notify(s);
    }
  }

  /** The one ack path: acknowledges a waiting managed session, then refreshes. No-op otherwise. */
  async ackSession(s: SessionView): Promise<void> {
    const id = s.session.tags?.id;
    if (!s.managed || !s.waiting || !id) return;
    await this.deps.status.ack(id).catch(() => undefined);
    await this.deps.refresher.refreshNow();
  }

  private async notify(s: SessionView): Promise<void> {
    const text = s.status === 'needs-attention' ? 'needs your input' : 'finished — your turn';
    const pick = await vscode.window.showInformationMessage(`${s.session.name}: ${text}`, 'Open');
    if (pick !== 'Open') return;
    this.deps.terminals.openSession(s.session);
    // Re-read: the session may have changed (or been acked) while the notification was up.
    const current = this.deps.refresher.current.sessions.find((x) => x.session.id === s.session.id);
    if (current) await this.ackSession(current);
  }

  private onFocus(tmuxSessionId: string): void {
    const s = this.deps.refresher.current.sessions.find((x) => x.session.id === tmuxSessionId);
    if (s) void this.ackSession(s);
  }

  private nextWaiting(): void {
    const next = pickNextWaiting(this.deps.refresher.current.sessions, this.lastOpenedId, this.deps.settings().includeUnrelated);
    if (!next) {
      void vscode.window.showInformationMessage('No sessions waiting');
      return;
    }
    this.lastOpenedId = next.session.id;
    this.deps.terminals.openSession(next.session);
    void this.ackSession(next);
  }
}
