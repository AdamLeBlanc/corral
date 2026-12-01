import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { aheadBehind, changedFiles, listTrackedAndUntracked, type ChangedFile } from '../git/changes';
import {
  buildFileTree, buildWorktreesRoot, orphanLabel, repoChildren, worktreeChildren, worktreeDescription, worktreeLabel,
  type FileTreeNode, type WorktreesNode, type WorktreeStats,
} from '../model/worktreesTree';
import type { AgentStatus, AppModel, WorktreeView } from '../model/types';
import type { Refresher } from '../services/refresher';

export type ChangesMode = 'branch' | 'uncommitted';

const WATCH_DEBOUNCE_MS = 1000;

interface ChangesResult {
  files: ChangedFile[];
  leftRef: string;
  error?: string;
}

interface Cached<T> {
  key: string;
  value: Promise<T>;
}

interface Watch {
  watcher: vscode.FileSystemWatcher;
  timer?: NodeJS.Timeout;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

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

async function walkAll(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name !== '.git') await walk(r);
      } else if (e.name !== '.git') {
        out.push(r);
      }
    }
  };
  await walk('');
  return out;
}

export class WorktreesView implements vscode.TreeDataProvider<WorktreesNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<WorktreesNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  readonly treeView: vscode.TreeView<WorktreesNode>;
  private readonly disposables: vscode.Disposable[] = [];

  private readonly modes = new Map<string, ChangesMode>();
  private readonly showAll = new Map<string, boolean>();
  private readonly changesCache = new Map<string, Cached<ChangesResult>>();
  private readonly statsCache = new Map<string, { key: string; value: WorktreeStats }>();
  private readonly statsPending = new Set<string>();
  private readonly filesCache = new Map<string, Cached<FileTreeNode>>();
  private readonly errors = new Map<string, string>();
  private readonly watches = new Map<string, Watch>();
  /** Bumped on explicit invalidation so cache keys change. */
  private generation = 0;
  private signature = '';

  constructor(private readonly refresher: Refresher) {
    this.treeView = vscode.window.createTreeView('agentTmux.worktrees', { treeDataProvider: this });
    this.signature = modelSignature(refresher.current);
    this.disposables.push(
      this.treeView,
      this.emitter,
      refresher.onDidChange((m) => this.onModel(m)),
      refresher.onDidRefreshGit(() => {
        this.invalidateAll();
        this.emitter.fire(undefined);
      }),
      this.treeView.onDidExpandElement((e) => {
        if (e.element.kind === 'worktree') this.watch(e.element.w);
      }),
      this.treeView.onDidCollapseElement((e) => {
        if (e.element.kind === 'worktree') this.unwatch(e.element.w.worktree.path);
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

  toggleShowAll(w: WorktreeView): void {
    this.showAll.set(w.worktree.path, !this.showAll.get(w.worktree.path));
    this.emitter.fire(undefined);
  }

  /** Reveals and expands the worktree's Changes node. */
  async revealChanges(w: WorktreeView): Promise<void> {
    await vscode.commands.executeCommand('agentTmux.worktrees.focus');
    await this.treeView.reveal({ kind: 'changes', w }, { select: true, focus: true, expand: true });
  }

  // ---- invalidation and watching --------------------------------------------------------------

  private invalidateAll(): void {
    this.generation++;
    this.changesCache.clear();
    this.errors.clear();
    this.statsCache.clear();
    this.filesCache.clear();
  }

  private invalidate(worktreePath: string): void {
    this.generation++;
    this.changesCache.delete(worktreePath);
    this.statsCache.delete(worktreePath);
    this.filesCache.delete(worktreePath);
  }

  private onModel(m: AppModel): void {
    const live = new Set(m.repos.flatMap((r) => r.worktrees.map((w) => w.worktree.path)));
    for (const p of [...this.watches.keys()]) if (!live.has(p)) this.unwatch(p);
    for (const cache of [this.changesCache, this.statsCache, this.filesCache]) {
      for (const p of [...cache.keys()]) if (!live.has(p)) cache.delete(p);
    }
    const sig = modelSignature(m);
    if (sig === this.signature) return;
    this.signature = sig;
    this.emitter.fire(undefined);
  }

  private watch(w: WorktreeView): void {
    const p = w.worktree.path;
    if (this.watches.has(p)) return;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(p), '**'));
    const entry: Watch = { watcher };
    const onEvent = (uri: vscode.Uri): void => {
      if (/[\\/]\.git([\\/]|$)/.test(uri.fsPath)) return;
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        entry.timer = undefined;
        this.invalidate(p);
        this.emitter.fire(undefined);
      }, WATCH_DEBOUNCE_MS);
    };
    watcher.onDidCreate(onEvent);
    watcher.onDidChange(onEvent);
    watcher.onDidDelete(onEvent);
    this.watches.set(p, entry);
  }

  private unwatch(p: string): void {
    const entry = this.watches.get(p);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.watcher.dispose();
    this.watches.delete(p);
  }

  // ---- lazy loaders ---------------------------------------------------------------------------

  private changes(w: WorktreeView): Promise<ChangesResult> {
    const p = w.worktree.path;
    const mode = this.mode(w);
    const key = `${w.worktree.head}|${w.base}|${mode}|${this.generation}`;
    const hit = this.changesCache.get(p);
    if (hit?.key === key) return hit.value;
    const value = changedFiles(p, { mode, base: w.base }).then(
      (r): ChangesResult => r,
      (e): ChangesResult => ({ files: [], leftRef: 'HEAD', error: errText(e) }),
    );
    void value.then((r) => {
      const had = this.errors.get(p);
      if (r.error) this.errors.set(p, r.error);
      else this.errors.delete(p);
      if (had !== r.error) this.emitter.fire(undefined);
    });
    this.changesCache.set(p, { key, value });
    return value;
  }

  private statsKey(w: WorktreeView): string {
    return `${w.worktree.head}|${w.base}|${this.mode(w)}|${this.generation}`;
  }

  private loadStats(w: WorktreeView, node: WorktreesNode): void {
    const p = w.worktree.path;
    const key = this.statsKey(w);
    const hit = this.statsCache.get(p);
    if (hit?.key === key) return;
    const pendingKey = `${p}|${key}`;
    if (this.statsPending.has(pendingKey)) return;
    this.statsPending.add(pendingKey);
    void (async () => {
      const [c, ab] = await Promise.all([this.changes(w), aheadBehind(p, w.base).catch(() => undefined)]);
      const value: WorktreeStats = { changed: c.error ? undefined : c.files.length, ahead: ab?.ahead, behind: ab?.behind };
      if (this.statsKey(w) === key) {
        this.statsCache.set(p, { key, value });
        this.emitter.fire(node);
      }
    })().finally(() => this.statsPending.delete(pendingKey));
  }

  private fileTree(w: WorktreeView): Promise<FileTreeNode> {
    const p = w.worktree.path;
    const all = this.showAll.get(p) === true;
    const key = `${all}|${this.generation}`;
    const hit = this.filesCache.get(p);
    if (hit?.key === key) return hit.value;
    const value = (all ? walkAll(p) : listTrackedAndUntracked(p).catch(() => [])).then(buildFileTree);
    this.filesCache.set(p, { key, value });
    return value;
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
        const c = await this.changes(n.w);
        return c.files.map((f) => ({ kind: 'change', w: n.w, f, leftRef: c.leftRef }));
      }
      case 'files':
        return this.dirChildren(n.w, (await this.fileTree(n.w)));
      case 'dir':
        return this.dirChildren(n.w, n.node);
      case 'sessions':
        return n.w.sessions.map((s) => ({ kind: 'session', s }));
      default:
        return [];
    }
  }

  private dirChildren(w: WorktreeView, node: FileTreeNode): WorktreesNode[] {
    return [...(node.children?.values() ?? [])].map((c) =>
      c.children ? { kind: 'dir', w, node: c } : { kind: 'file', w, relPath: c.relPath },
    );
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
        const rel = n.kind === 'dir' ? n.node.relPath : n.relPath;
        const i = rel.lastIndexOf('/');
        if (i < 0) return { kind: 'files', w: n.w };
        return { kind: 'dir', w: n.w, node: { name: path.posix.basename(rel.slice(0, i)), relPath: rel.slice(0, i), children: new Map() } };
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
        const stats = this.statsCache.get(w.worktree.path);
        if (stats?.key === this.statsKey(w)) item.description = worktreeDescription(w, stats.value);
        else {
          item.description = worktreeDescription(w);
          this.loadStats(w, n);
        }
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
        const error = this.errors.get(n.w.worktree.path);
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
        item.command = { command: 'agentTmux.openChange', title: 'Open Diff', arguments: [n] };
        return item;
      }
      case 'files': {
        const item = new vscode.TreeItem('Files', C.Collapsed);
        item.id = `files:${n.w.worktree.path}`;
        item.contextValue = 'files';
        item.description = this.showAll.get(n.w.worktree.path) ? 'all' : 'tracked';
        item.iconPath = new vscode.ThemeIcon('files');
        return item;
      }
      case 'dir': {
        const item = new vscode.TreeItem(n.node.name, C.Collapsed);
        item.id = `dir:${n.w.worktree.path}:${n.node.relPath}`;
        item.contextValue = 'dir';
        item.resourceUri = vscode.Uri.file(path.join(n.w.worktree.path, n.node.relPath));
        item.iconPath = vscode.ThemeIcon.Folder;
        return item;
      }
      case 'file': {
        const abs = path.join(n.w.worktree.path, n.relPath);
        const item = new vscode.TreeItem(path.posix.basename(n.relPath), C.None);
        item.id = `file:${n.w.worktree.path}:${n.relPath}`;
        item.contextValue = 'file';
        item.resourceUri = vscode.Uri.file(abs);
        item.iconPath = vscode.ThemeIcon.File;
        item.command = { command: 'agentTmux.openWorktreeFile', title: 'Open File', arguments: [n] };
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
        item.command = { command: 'agentTmux.openSession', title: 'Open Session', arguments: [n] };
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
