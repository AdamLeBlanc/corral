import * as path from 'node:path';
import type { ChangedFile } from '../git/changes';
import { ignoredSet, isIgnored, type DirEntry, type WorktreeStats } from '../model/worktreesTree';

export type ChangesMode = 'branch' | 'uncommitted';

export interface ChangesResult {
  files: ChangedFile[];
  leftRef: string;
  error?: string;
}

/** The git/fs operations the data layer needs; injected so it stays vscode- and git-free in tests. */
export interface GitFns {
  changedFiles(worktree: string, o: { mode: ChangesMode; base: string }): Promise<{ files: ChangedFile[]; leftRef: string }>;
  aheadBehind(worktree: string, base: string): Promise<{ ahead: number; behind: number }>;
  listIgnored(worktree: string): Promise<string[]>;
  listDir(worktree: string, rel: string): Promise<DirEntry[]>;
}

/** A folder entry with whether git ignores it (or a folder above it). */
export type FileEntry = DirEntry & { ignored: boolean };

/** One worktree's file data: the ignored set and the raw listings of the folders read so far. */
interface FilesData {
  ignored: Promise<Set<string>>;
  dirs: Map<string, Promise<DirEntry[]>>;
}

/** A file watcher event inside a worktree; relPath is posix and relative to the worktree root. */
export interface FsEvent {
  kind: 'create' | 'change' | 'delete';
  relPath: string;
}

/** The inputs a worktree's cached data depends on. */
export interface WorktreeKey {
  path: string;
  head: string;
  base: string;
}

interface Cached<T> {
  key: string;
  value: Promise<T>;
}

/** A changes key without its generation: the head, base and mode it was computed for. */
const inputsOf = (key: string): string => key.slice(0, key.lastIndexOf('|'));

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The deepest known worktree containing eventPath (so nested worktrees own their own events). */
export function ownerWorktree(eventPath: string, worktreePaths: string[]): string | undefined {
  let best: string | undefined;
  for (const p of worktreePaths) {
    if (eventPath === p || eventPath.startsWith(p.endsWith(path.sep) ? p : p + path.sep)) {
      if (best === undefined || p.length > best.length) best = p;
    }
  }
  return best;
}

/**
 * Lazy per-worktree caches of changes, ahead/behind stats and file trees. Invalidation is per worktree
 * (a generation counter in each key); results that finish after being superseded never touch current state.
 */
export class WorktreeData {
  private readonly gens = new Map<string, number>();
  private epoch = 0;
  private readonly changesCache = new Map<string, Cached<ChangesResult>>();
  // Kept across invalidation: a stale value is still shown (for the same head, base and mode) while the next loads.
  private readonly statsCache = new Map<string, { key: string; value: WorktreeStats }>();
  private readonly statsPending = new Set<string>();
  private readonly filesCache = new Map<string, FilesData>();
  private readonly errors = new Map<string, string>();

  /** onChange(path) fires when async data for that worktree arrived or its error state changed. */
  constructor(
    private readonly git: GitFns,
    private readonly onChange: (worktreePath: string) => void,
  ) {}

  private gen(p: string): string {
    return `${this.epoch}.${this.gens.get(p) ?? 0}`;
  }

  /** Drops everything cached for one worktree. */
  invalidate(p: string): void {
    this.invalidateChanges(p);
    this.filesCache.delete(p);
  }

  private invalidateChanges(p: string): void {
    this.gens.set(p, (this.gens.get(p) ?? 0) + 1);
    this.changesCache.delete(p);
    this.errors.delete(p);
  }

  invalidateAll(): void {
    this.epoch++;
    this.changesCache.clear();
    this.filesCache.clear();
    this.errors.clear();
  }

  /**
   * Applies file watcher events: changes and stats always reload, but only the folders whose listing changed
   * are re-read. A content edit keeps the ignored set; a create, a delete or a `.gitignore` edit refetches it,
   * since the set lists the ignored paths that exist.
   */
  fsChanged(p: string, events: FsEvent[]): void {
    this.invalidateChanges(p);
    const files = this.filesCache.get(p);
    if (!files) return;
    if (events.some((e) => e.kind !== 'change' || path.posix.basename(e.relPath) === '.gitignore')) {
      files.ignored = this.fetchIgnored(p);
    }
    for (const e of events) {
      if (e.kind === 'change') continue;
      const i = e.relPath.lastIndexOf('/');
      files.dirs.delete(i < 0 ? '' : e.relPath.slice(0, i));
      // A created or deleted folder: drop its own listing and everything read beneath it.
      for (const rel of [...files.dirs.keys()]) {
        if (rel === e.relPath || rel.startsWith(`${e.relPath}/`)) files.dirs.delete(rel);
      }
    }
  }

  private fetchIgnored(p: string): Promise<Set<string>> {
    // A failed lookup only loses the dimming, never the tree.
    return this.git.listIgnored(p).then(ignoredSet, () => new Set<string>());
  }

  /** Drops data for worktrees that no longer exist. */
  forget(live: Set<string>): void {
    for (const m of [this.changesCache, this.statsCache, this.filesCache, this.errors, this.gens] as Array<Map<string, unknown>>) {
      for (const p of [...m.keys()]) if (!live.has(p)) m.delete(p);
    }
  }

  error(p: string): string | undefined {
    return this.errors.get(p);
  }

  private changesKey(k: WorktreeKey, mode: ChangesMode): string {
    return `${k.head}|${k.base}|${mode}|${this.gen(k.path)}`;
  }

  changes(k: WorktreeKey, mode: ChangesMode): Promise<ChangesResult> {
    const key = this.changesKey(k, mode);
    const hit = this.changesCache.get(k.path);
    if (hit?.key === key) return hit.value;
    const value = this.git.changedFiles(k.path, { mode, base: k.base }).then(
      (r): ChangesResult => r,
      (e): ChangesResult => ({ files: [], leftRef: 'HEAD', error: errText(e) }),
    );
    this.changesCache.set(k.path, { key, value });
    void value.then((r) => {
      if (this.changesCache.get(k.path)?.key !== key) return; // superseded
      const had = this.errors.get(k.path);
      if (r.error) this.errors.set(k.path, r.error);
      else this.errors.delete(k.path);
      if (had !== r.error) this.onChange(k.path);
    });
    return value;
  }

  /**
   * The worktree's stats, or the last ones loaded for the same head, base and mode while newer ones load
   * (so the counts don't blink out on every refresh). Call loadStats to bring them up to date.
   */
  stats(k: WorktreeKey, mode: ChangesMode): WorktreeStats | undefined {
    const hit = this.statsCache.get(k.path);
    return hit && inputsOf(hit.key) === inputsOf(this.changesKey(k, mode)) ? hit.value : undefined;
  }

  /** Starts loading stats unless cached or already loading; notifies via onChange when done. */
  loadStats(k: WorktreeKey, mode: ChangesMode): void {
    const key = this.changesKey(k, mode);
    if (this.statsCache.get(k.path)?.key === key) return;
    const pending = `${k.path}|${key}`;
    if (this.statsPending.has(pending)) return;
    this.statsPending.add(pending);
    void (async () => {
      const [c, ab] = await Promise.all([this.changes(k, mode), this.git.aheadBehind(k.path, k.base).catch(() => undefined)]);
      if (this.changesKey(k, mode) !== key) return; // superseded
      this.statsCache.set(k.path, {
        key,
        value: { changed: c.error ? undefined : c.files.length, ahead: ab?.ahead, behind: ab?.behind },
      });
      this.onChange(k.path);
    })().finally(() => this.statsPending.delete(pending));
  }

  /**
   * The entries of one folder (rel = '' for the root), read on first use and cached until invalidated.
   * A folder that can't be read lists as empty and isn't cached, so the next look tries again.
   */
  async dirEntries(p: string, rel: string): Promise<FileEntry[]> {
    let files = this.filesCache.get(p);
    if (!files) {
      files = { ignored: this.fetchIgnored(p), dirs: new Map() };
      this.filesCache.set(p, files);
    }
    let list = files.dirs.get(rel);
    if (!list) {
      const read = this.git.listDir(p, rel);
      const cache = files.dirs;
      cache.set(rel, read);
      void read.catch(() => {
        if (cache.get(rel) === read) cache.delete(rel);
      });
      list = read;
    }
    const [entries, set] = await Promise.all([list.catch((): DirEntry[] => []), files.ignored]);
    return entries.map((e) => ({ ...e, ignored: isIgnored(e.relPath, set) }));
  }
}
