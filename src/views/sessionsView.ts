import * as vscode from 'vscode';
import { buildSessionsRoot, otherLabel, sessionsChildren, type SessionsNode } from '../model/sessionsTree';
import type { AgentStatus, SessionView } from '../model/types';
import type { Refresher } from '../services/refresher';

const OTHER_EXPANDED_KEY = 'agentTmux.otherExpanded';

const STATUS_ICON: Record<AgentStatus, () => vscode.ThemeIcon> = {
  working: () => new vscode.ThemeIcon('sync~spin'),
  'needs-attention': () => new vscode.ThemeIcon('bell-dot', new vscode.ThemeColor('list.warningForeground')),
  idle: () => new vscode.ThemeIcon('check'),
  exited: () => new vscode.ThemeIcon('error'),
  unknown: () => new vscode.ThemeIcon('terminal'),
};

function sessionContext(s: SessionView): string {
  if (s.managed && s.status === 'exited' && s.agentPaneId) return 'session.managed.exited';
  return `session.${s.managed ? 'managed' : 'unmanaged'}${s.pinned ? '.pinned' : ''}`;
}

function sessionDescription(s: SessionView): string | undefined {
  const parts: string[] = [];
  if (s.status === 'idle') parts.push('done');
  const tags = s.session.tags;
  if (s.managed && tags) parts.push(`${tags.provider} · ${tags.branch}`);
  if (s.gpu) parts.push(s.gpu);
  return parts.length ? parts.join(' · ') : undefined;
}

export class SessionsView implements vscode.TreeDataProvider<SessionsNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<SessionsNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly disposables: vscode.Disposable[] = [];
  readonly treeView: vscode.TreeView<SessionsNode>;

  constructor(
    private readonly refresher: Refresher,
    private readonly workspaceState: vscode.Memento,
  ) {
    this.treeView = vscode.window.createTreeView('agentTmux.sessions', { treeDataProvider: this });
    this.disposables.push(
      this.treeView,
      this.emitter,
      refresher.onDidChange(() => this.emitter.fire(undefined)),
      this.treeView.onDidExpandElement((e) => {
        if (e.element.kind === 'other') void this.workspaceState.update(OTHER_EXPANDED_KEY, true);
      }),
      this.treeView.onDidCollapseElement((e) => {
        if (e.element.kind === 'other') void this.workspaceState.update(OTHER_EXPANDED_KEY, false);
      }),
    );
  }

  getParent(n: SessionsNode): SessionsNode | undefined {
    const m = this.refresher.current;
    switch (n.kind) {
      case 'restorableEntry':
        return { kind: 'restorable', entries: m.restorable };
      case 'window':
      case 'pane':
        return { kind: 'session', s: n.s };
      case 'session':
        return n.s.related ? undefined : { kind: 'other', sessions: m.sessions.filter((s) => !s.related), waiting: 0 };
      default:
        return undefined;
    }
  }

  /** Focuses the view and expands the Restorable group. */
  async revealRestorable(): Promise<void> {
    await vscode.commands.executeCommand('agentTmux.sessions.focus');
    const entries = this.refresher.current.restorable;
    if (entries.length === 0) return;
    await this.treeView.reveal({ kind: 'restorable', entries }, { expand: true, focus: true, select: false });
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  getChildren(n?: SessionsNode): SessionsNode[] {
    return n ? sessionsChildren(n) : buildSessionsRoot(this.refresher.current);
  }

  getTreeItem(n: SessionsNode): vscode.TreeItem {
    const C = vscode.TreeItemCollapsibleState;
    switch (n.kind) {
      case 'session': {
        const item = new vscode.TreeItem(n.s.session.name, n.s.windows.length ? C.Collapsed : C.None);
        item.id = `session:${n.s.session.id}`;
        item.contextValue = sessionContext(n.s);
        item.iconPath = STATUS_ICON[n.s.status]();
        item.description = sessionDescription(n.s);
        item.tooltip = n.s.session.path;
        item.command = { command: 'agentTmux.openSession', title: 'Open Session', arguments: [n] };
        return item;
      }
      case 'window': {
        const item = new vscode.TreeItem(`${n.w.index}: ${n.w.name}`, n.w.panes.length ? C.Collapsed : C.None);
        item.id = `window:${n.w.id}`;
        item.contextValue = 'window';
        item.iconPath = new vscode.ThemeIcon('window');
        return item;
      }
      case 'pane': {
        const item = new vscode.TreeItem(n.p.isAgent ? `pane ${n.p.index} (agent)` : `pane ${n.p.index}`, C.None);
        item.id = `pane:${n.p.id}`;
        item.contextValue = 'pane';
        item.description = n.p.currentCommand;
        item.iconPath = new vscode.ThemeIcon(n.p.dead ? 'error' : 'terminal');
        return item;
      }
      case 'restorable': {
        const item = new vscode.TreeItem('Restorable', C.Collapsed);
        item.id = 'restorable';
        item.contextValue = 'restorable';
        item.description = String(n.entries.length);
        item.iconPath = new vscode.ThemeIcon('history');
        return item;
      }
      case 'restorableEntry': {
        const item = new vscode.TreeItem(n.e.sessionName, C.None);
        item.id = `restorableEntry:${n.e.id}`;
        item.contextValue = 'restorableEntry';
        item.description = `${n.e.provider} · ${n.e.branch}`;
        item.iconPath = new vscode.ThemeIcon('debug-restart');
        return item;
      }
      case 'other': {
        const expanded = this.workspaceState.get<boolean>(OTHER_EXPANDED_KEY, false);
        const item = new vscode.TreeItem(otherLabel(n), expanded ? C.Expanded : C.Collapsed);
        item.id = 'other';
        item.contextValue = 'other';
        item.iconPath = new vscode.ThemeIcon('layers');
        return item;
      }
      case 'empty': {
        const item = new vscode.TreeItem(n.message, C.None);
        item.contextValue = 'empty';
        return item;
      }
    }
  }
}
