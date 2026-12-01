import * as path from 'node:path';
import * as vscode from 'vscode';
import { aheadBehind, changedFiles, listIgnored, type ChangedFile } from '../git/changes';
import {
  buildWorktreesRoot, orphanLabel, repoChildren, worktreeChildren, worktreeDescription, worktreeLabel,
  type WorktreesNode,
} from '../model/worktreesTree';
import type { AgentStatus, AppModel, WorktreeView } from '../model/types';
import type { Refresher } from '../services/refresher';
import { entryUri, IgnoredDecorations } from './ignoredDecorations';
import { shownOnExpand } from './expansion';
import { listDir } from './listDir';
import { ownerWorktree, WorktreeData, type ChangesMode, type FsEvent, type WorktreeKey } from './worktreeData';

const WATCH_DEBOUNCE_MS = 1000;

interface Watch {
  watcher: vscode.FileSystemWatcher;
  timer?: NodeJS.Timeout;
  /** Events gathered during the current debounce window. */
  events: FsEvent[];
}

const KIND_ICON: Record<ChangedFile['kind'], { id: string; color: string }> = {
  M: { id: 'diff-modified', color: 'gitDecoration.modifiedResourceForeground' },
  A: { id: 'diff-added', color: 'gitDecoration.addedResourceForeground' },
  D: { id: 'diff-removed', color: 'gitDecoration.deletedResourceForeground' },
  R: { id: 'diff-renamed', color: 'gitDecoration.renamedResourceForeground' },
  U: { id: 'diff-added', color: 'gitDecoration.untrackedResourceForeground' },
};

const STATUS_ICON: Record<AgentStatus, string> = {
  working: 'sync~spin', 'needs-attention': 'bell-dot', idle: 'check', exited: 'error', unknown: 'terminal',
};

/** Changes whenever something the tree shows changes; unrelated polls don't redraw it. */
function modelSignature(m: AppModel): string {
  return JSON.stringify(
    m.repos.map((r) => [
      r.root,
      r.worktrees.map((w) => [
        w.worktree.path, w.worktree.branch, w.worktree.head, w.state, w.base,
        w.sessions.map((s) => [s.session.id, s.session.name, s.status, s.waiting]),
      ]),
    ]),
  );
}

export class WorktreesView implements vscode.TreeDataProvider<WorktreesNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<WorktreesNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  readonly treeView: vscode.TreeView<WorktreesNode>;
  private readonly disposables: vscode.Disposable[] = [];

  private readonly modes = new Map<string, ChangesMode>();
  private readonly watches = new Map<string, Watch>();
  /** Worktrees the user left expanded (even if a collapsed repo hides them), and repos whose Orphaned group is. */
  private readonly expanded = new Set<string>();
  private readonly expandedGroups = new Set<string>();
  private readonly nodes = new Map<string, WorktreesNode>();
  private readonly data: WorktreeData;
  private signature = '';

  constructor(private readonly refresher: Refresher) {
    this.data = new WorktreeData(
      { changedFiles, aheadBehind, listIgnored, listDir },
      (p) => this.emitter.fire(this.nodes.get(p)),
    );
    this.treeView = vscode.window.createTreeView('corral.worktrees', { treeDataProvider: this });
    this.signature = modelSignature(refresher.current);
    this.disposables.push(
      this.treeView,
      this.emitter,
      vscode.window.registerFileDecorationProvider(new IgnoredDecorations()),
      refresher.onDidChange((m) => this.onModel(m)),
      refresher.onDidRefreshGit(() => {
        this.data.invalidateAll();
        this.emitter.fire(undefined);
      }),
      this.treeView.onDidExpandElement((e) => {
        const n = e.element;
        if (n.kind === 'worktree') this.expanded.add(n.w.worktree.path);
        else if (n.kind === 'orphanGroup') this.expandedGroups.add(n.repo);
        for (const w of shownOnExpand(n, this.refresher.current, this.expanded, this.expandedGroups)) this.resume(w);
      }),
      this.treeView.onDidCollapseElement((e) => {
        const n = e.element;
        const m = this.refresher.current;
        if (n.kind === 'worktree') {
          this.expanded.delete(n.w.worktree.path);
          this.unwatch(n.w.worktree.path);
        } else if (n.kind === 'orphanGroup') {
          // Collapsing a container hides everything beneath it, so stop watching those worktrees too.
          this.expandedGroups.delete(n.repo);
          const r = m.repos.find((x) => x.root === n.repo);
          r?.worktrees.filter((w) => w.state === 'orphaned').forEach((w) => this.unwatch(w.worktree.path));
        } else if (n.kind === 'repo') {
          m.repos.find((x) => x.root === n.r.root)?.worktrees.forEach((w) => this.unwatch(w.worktree.path));
        }
      }),
      { dispose: () => [...this.watches.keys()].forEach((p) => this.unwatch(p)) },
    );
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  // ---- state toggles --------------------------------------------------------------------------

  mode(w: WorktreeView): ChangesMode {
    return this.modes.get(w.worktree.path) ?? 'branch';
  }

  toggleMode(w: WorktreeView): void {
    this.modes.set(w.worktree.path, this.mode(w) === 'branch' ? 'uncommitted' : 'branch');
    this.emitter.fire(undefined);
  }

  /** Reveals and expands the worktree's Changes node. */
  async revealChanges(w: WorktreeView): Promise<void> {
    await vscode.commands.executeCommand('corral.worktrees.focus');
    await this.treeView.reveal({ kind: 'changes', w }, { select: true, focus: true, expand: true });
  }

  // ---- invalidation and watching --------------------------------------------------------------

  private onModel(m: AppModel): void {
    const live = new Set(m.repos.flatMap((r) => r.worktrees.map((w) => w.worktree.path)));
    for (const p of [...this.watches.keys()]) if (!live.has(p)) this.unwatch(p);
    this.data.forget(live);
    for (const p of [...this.nodes.keys()]) if (!live.has(p)) this.nodes.delete(p);
    for (const p of [...this.expanded]) if (!live.has(p)) this.expanded.delete(p);
    const roots = new Set(m.repos.map((r) => r.root));
    for (const r of [...this.expandedGroups]) if (!roots.has(r)) this.expandedGroups.delete(r);
    const sig = modelSignature(m);
    if (sig === this.signature) return;
    this.signature = sig;
    this.emitter.fire(undefined);
  }

  /** A worktree back in view: nothing watched it meanwhile, so reload what an agent may have changed, then watch. */
  private resume(w: WorktreeView): void {
    const p = w.worktree.path;
    if (this.watches.has(p)) return;
    this.data.invalidate(p);
    const node = this.nodes.get(p);
    if (node) this.emitter.fire(node);
    this.watch(w);
  }

  private watch(w: WorktreeView): void {
    const p = w.worktree.path;
    if (this.watches.has(p)) return;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(p), '**'));
    const entry: Watch = { watcher, events: [] };
    const onEvent = (kind: FsEvent['kind']) => (uri: vscode.Uri): void => {
      if (/[\\/]\.git([\\/]|$)/.test(uri.fsPath)) return;
      // Events from nested worktrees (e.g. under .claude/worktrees) belong to those worktrees.
      if (ownerWorktree(uri.fsPath, this.knownPaths()) !== p) return;
      entry.events.push({ kind, relPath: path.relative(p, uri.fsPath).split(path.sep).join('/') });
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        entry.timer = undefined;
        this.data.fsChanged(p, entry.events.splice(0));
        this.emitter.fire(this.nodes.get(p));
      }, WATCH_DEBOUNCE_MS);
    };
    watcher.onDidCreate(onEvent('create'));
    watcher.onDidChange(onEvent('change'));
    watcher.onDidDelete(onEvent('delete'));
    this.watches.set(p, entry);
  }

  private knownPaths(): string[] {
    return this.refresher.current.repos.flatMap((r) => r.worktrees.map((w) => w.worktree.path));
  }

  private unwatch(p: string): void {
    const entry = this.watches.get(p);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.watcher.dispose();
    this.watches.delete(p);
  }

  private key(w: WorktreeView): WorktreeKey {
    return { path: w.worktree.path, head: w.worktree.head, base: w.base };
  }

  // ---- TreeDataProvider -----------------------------------------------------------------------

  async getChildren(n?: WorktreesNode): Promise<WorktreesNode[]> {
    if (!n) return buildWorktreesRoot(this.refresher.current);
    switch (n.kind) {
      case 'repo':
        return repoChildren(n.r);
      case 'orphanGroup':
        return n.items.map((w) => ({ kind: 'worktree', w }));
      case 'worktree':
        return worktreeChildren(n.w);
      case 'changes': {
        const c = await this.data.changes(this.key(n.w), this.mode(n.w));
        return c.files.map((f) => ({ kind: 'change', w: n.w, f, leftRef: c.leftRef }));
      }
      case 'files':
        return this.dirChildren(n.w, '');
      case 'dir':
        return this.dirChildren(n.w, n.relPath);
      case 'sessions':
        return n.w.sessions.map((s) => ({ kind: 'session', s }));
      default:
        return [];
    }
  }

  private async dirChildren(w: WorktreeView, rel: string): Promise<WorktreesNode[]> {
    const entries = await this.data.dirEntries(w.worktree.path, rel);
    return entries.map(({ relPath, isDir, ignored }) => ({ kind: isDir ? 'dir' : 'file', w, relPath, ignored }));
  }

  getParent(n: WorktreesNode): WorktreesNode | undefined {
    const m = this.refresher.current;
    switch (n.kind) {
      case 'worktree': {
        if (n.w.state === 'orphaned') {
          const r = m.repos.find((x) => x.root === n.w.repo);
          const items = r?.worktrees.filter((w) => w.state === 'orphaned') ?? [];
          return { kind: 'orphanGroup', repo: n.w.repo, items };
        }
        const r = m.repos.find((x) => x.root === n.w.repo);
        return m.repos.length > 1 && r ? { kind: 'repo', r } : undefined;
      }
      case 'orphanGroup': {
        const r = m.repos.find((x) => x.root === n.repo);
        return m.repos.length > 1 && r ? { kind: 'repo', r } : undefined;
      }
      case 'changes':
      case 'files':
      case 'sessions':
        return { kind: 'worktree', w: n.w };
      case 'change':
        return { kind: 'changes', w: n.w };
      case 'dir':
      case 'file': {
        const i = n.relPath.lastIndexOf('/');
        if (i < 0) return { kind: 'files', w: n.w };
        // Only the id matters to reveal (used on Changes, never on files), so the parent's dimming isn't looked up.
        return { kind: 'dir', w: n.w, relPath: n.relPath.slice(0, i), ignored: false };
      }
      case 'session': {
        const w = m.repos.flatMap((r) => r.worktrees).find((x) => x.sessions.some((s) => s.session.id === n.s.session.id));
        return w ? { kind: 'sessions', w } : undefined;
      }
      default:
        return undefined;
    }
  }

  getTreeItem(n: WorktreesNode): vscode.TreeItem {
    const C = vscode.TreeItemCollapsibleState;
    switch (n.kind) {
      case 'repo': {
        const item = new vscode.TreeItem(path.basename(n.r.root), C.Expanded);
        item.id = `repo:${n.r.root}`;
        item.contextValue = 'repo';
        item.iconPath = new vscode.ThemeIcon('repo');
        item.tooltip = n.r.root;
        return item;
      }
      case 'orphanGroup': {
        const item = new vscode.TreeItem(orphanLabel(n.items.length), C.Collapsed);
        item.id = `orphans:${n.repo}`;
        item.contextValue = 'orphanGroup';
        item.iconPath = new vscode.ThemeIcon('circle-outline', new vscode.ThemeColor('disabledForeground'));
        return item;
      }
      case 'worktree': {
        const w = n.w;
        const item = new vscode.TreeItem(worktreeLabel(w), C.Collapsed);
        item.id = `worktree:${w.worktree.path}`;
        item.contextValue = `worktree.${w.state}`;
        this.nodes.set(w.worktree.path, n);
        const stats = this.data.stats(this.key(w), this.mode(w));
        item.description = worktreeDescription(w, stats);
        this.data.loadStats(this.key(w), this.mode(w)); // no-op when current; refreshes a stale value shown above
        item.tooltip = `${w.worktree.path}\nbase: ${w.base}`;
        item.iconPath = this.stateIcon(w);
        return item;
      }
      case 'changes': {
        const mode = this.mode(n.w);
        const item = new vscode.TreeItem('Changes', C.Collapsed);
        item.id = `changes:${n.w.worktree.path}`;
        item.contextValue = 'changes';
        item.description = mode === 'branch' ? `vs ${n.w.base}` : 'uncommitted';
        item.iconPath = new vscode.ThemeIcon('git-compare');
        const error = this.data.error(n.w.worktree.path);
        if (error) {
          item.description = 'git error';
          item.tooltip = error;
        }
        return item;
      }
      case 'change': {
        const base = path.posix.basename(n.f.path);
        const dir = path.posix.dirname(n.f.path);
        const item = new vscode.TreeItem(base, C.None);
        item.id = `change:${n.w.worktree.path}:${n.f.path}`;
        item.contextValue = 'change';
        item.description = `${n.f.kind}${dir === '.' ? '' : ` ${dir}`}`;
        item.tooltip = n.f.oldPath ? `${n.f.oldPath} → ${n.f.path}` : n.f.path;
        const icon = KIND_ICON[n.f.kind];
        item.iconPath = new vscode.ThemeIcon(icon.id, new vscode.ThemeColor(icon.color));
        item.command = { command: 'corral.openChange', title: 'Open Diff', arguments: [n] };
        return item;
      }
      case 'files': {
        const item = new vscode.TreeItem('Files', C.Collapsed);
        item.id = `files:${n.w.worktree.path}`;
        item.contextValue = 'files';
        item.iconPath = new vscode.ThemeIcon('files');
        return item;
      }
      case 'dir': {
        const item = new vscode.TreeItem(path.posix.basename(n.relPath), C.Collapsed);
        item.id = `dir:${n.w.worktree.path}:${n.relPath}`;
        item.contextValue = 'dir';
        item.resourceUri = entryUri(path.join(n.w.worktree.path, n.relPath), n.ignored);
        item.iconPath = vscode.ThemeIcon.Folder;
        return item;
      }
      case 'file': {
        const abs = path.join(n.w.worktree.path, n.relPath);
        const item = new vscode.TreeItem(path.posix.basename(n.relPath), C.None);
        item.id = `file:${n.w.worktree.path}:${n.relPath}`;
        item.contextValue = 'file';
        item.resourceUri = entryUri(abs, n.ignored);
        item.iconPath = vscode.ThemeIcon.File;
        item.command = { command: 'corral.openWorktreeFile', title: 'Open File', arguments: [n] };
        return item;
      }
      case 'sessions': {
        const item = new vscode.TreeItem('Sessions', C.Expanded);
        item.id = `sessions:${n.w.worktree.path}`;
        item.contextValue = 'sessions';
        item.description = String(n.w.sessions.length);
        item.iconPath = new vscode.ThemeIcon('server-process');
        return item;
      }
      case 'session': {
        const item = new vscode.TreeItem(n.s.session.name, C.None);
        item.id = `wsession:${n.s.session.id}`;
        item.contextValue = n.s.managed ? 'session.managed' : 'session.unmanaged';
        item.iconPath = new vscode.ThemeIcon(STATUS_ICON[n.s.status]);
        item.description = n.s.status;
        item.command = { command: 'corral.openSession', title: 'Open Session', arguments: [n] };
        return item;
      }
    }
  }

  private stateIcon(w: WorktreeView): vscode.ThemeIcon {
    switch (w.state) {
      case 'main':
        return new vscode.ThemeIcon('repo');
      case 'active':
        return new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('charts.green'));
      case 'restorable':
        return new vscode.ThemeIcon('history');
      case 'orphaned':
        return new vscode.ThemeIcon('circle-outline', new vscode.ThemeColor('disabledForeground'));
    }
  }
}
