import type { ChangedFile } from '../git/changes';
import type { AppModel, RepoView, SessionView, WorktreeView } from './types';

export interface FileTreeNode {
  name: string;
  relPath: string;
  /** null = file */
  children: Map<string, FileTreeNode> | null;
}

export type WorktreesNode =
  | { kind: 'repo'; r: RepoView }
  | { kind: 'worktree'; w: WorktreeView }
  | { kind: 'orphanGroup'; repo: string; items: WorktreeView[] }
  | { kind: 'changes'; w: WorktreeView }
  | { kind: 'change'; w: WorktreeView; f: ChangedFile; leftRef: string }
  | { kind: 'files'; w: WorktreeView }
  | { kind: 'dir'; w: WorktreeView; node: FileTreeNode }
  | { kind: 'file'; w: WorktreeView; relPath: string }
  | { kind: 'sessions'; w: WorktreeView }
  | { kind: 'session'; s: SessionView };

export interface WorktreeStats {
  changed?: number;
  ahead?: number;
  behind?: number;
}

export const orphanLabel = (n: number): string => `Orphaned (${n})`;

export function repoChildren(r: RepoView): WorktreesNode[] {
  const of = (state: WorktreeView['state']): WorktreesNode[] =>
    r.worktrees.filter((w) => w.state === state).map((w) => ({ kind: 'worktree', w }));
  const orphans = r.worktrees.filter((w) => w.state === 'orphaned');
  const nodes = [...of('main'), ...of('active'), ...of('restorable')];
  if (orphans.length > 0) nodes.push({ kind: 'orphanGroup', repo: r.root, items: orphans });
  return nodes;
}

export function buildWorktreesRoot(m: AppModel): WorktreesNode[] {
  if (m.repos.length === 1) return repoChildren(m.repos[0]);
  return m.repos.map((r) => ({ kind: 'repo', r }));
}

export function worktreeChildren(w: WorktreeView): WorktreesNode[] {
  const nodes: WorktreesNode[] = [{ kind: 'changes', w }, { kind: 'files', w }];
  if (w.sessions.length > 0) nodes.push({ kind: 'sessions', w });
  return nodes;
}

export const worktreeLabel = (w: WorktreeView): string => w.worktree.branch ?? '(detached)';

const STATE_TEXT: Record<WorktreeView['state'], string> = {
  main: 'main',
  active: '● active',
  restorable: '⟲ restorable',
  orphaned: '○ orphaned',
};

export function worktreeDescription(w: WorktreeView, s: WorktreeStats = {}): string {
  const parts = [STATE_TEXT[w.state]];
  const stats = [
    s.changed !== undefined ? `+${s.changed}` : '',
    s.ahead !== undefined ? `↑${s.ahead}` : '',
    s.behind !== undefined ? `↓${s.behind}` : '',
  ].filter(Boolean);
  if (stats.length > 0) parts.push(stats.join(' '));
  return parts.join(' · ');
}

export function buildFileTree(paths: string[]): FileTreeNode {
  const root: FileTreeNode = { name: '', relPath: '', children: new Map() };
  for (const p of paths) {
    const segs = p.split('/').filter(Boolean);
    let cur = root;
    segs.forEach((name, i) => {
      const isFile = i === segs.length - 1;
      let next = cur.children!.get(name);
      if (!next) {
        next = { name, relPath: segs.slice(0, i + 1).join('/'), children: isFile ? null : new Map() };
        cur.children!.set(name, next);
      }
      cur = next;
    });
  }
  sortTree(root);
  return root;
}

function sortTree(n: FileTreeNode): void {
  if (!n.children) return;
  const entries = [...n.children.values()].sort((a, b) => {
    if ((a.children === null) !== (b.children === null)) return a.children === null ? 1 : -1;
    return a.name.localeCompare(b.name);
  });
  n.children = new Map(entries.map((e) => [e.name, e]));
  entries.forEach(sortTree);
}

/** One entry of a folder read from disk; relPath is POSIX, relative to the worktree. */
export interface DirEntry {
  name: string;
  relPath: string;
  isDir: boolean;
}

/** Folders first, then files, each by name. */
export function sortEntries(entries: DirEntry[]): DirEntry[] {
  return [...entries].sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)));
}

/**
 * `git ls-files --others --ignored --directory` output as a set of relPaths. git also prints a folder that
 * merely contains ignored files (`src/` then `src/debug.log`); only a `dir/` with nothing listed under it
 * is itself ignored.
 */
export function ignoredSet(lines: string[]): Set<string> {
  // Sorted, every line under `dir/` sits right after it, so one look ahead is enough.
  const sorted = [...new Set(lines)].sort();
  const set = new Set<string>();
  sorted.forEach((l, i) => {
    if (!l.endsWith('/')) set.add(l);
    else if (!sorted[i + 1]?.startsWith(l)) set.add(l.slice(0, -1));
  });
  return set;
}

/** True if relPath or one of its ancestor folders is in the set. */
export function isIgnored(relPath: string, set: Set<string>): boolean {
  for (let i = relPath.indexOf('/'); i >= 0; i = relPath.indexOf('/', i + 1)) {
    if (set.has(relPath.slice(0, i))) return true;
  }
  return set.has(relPath);
}
