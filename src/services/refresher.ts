import * as vscode from 'vscode';
import { BUILTIN_PROVIDERS, mergeProviders } from '../config/providers';
import { defaultBranch, listWorktrees, repoRootOf } from '../git/worktrees';
import { buildAppModel, type ModelInputs } from '../model/buildModel';
import { FallbackTracker, StatusTracker } from '../model/status';
import type { AppModel } from '../model/types';
import type { Settings } from '../settings';
import type { Registry } from '../state/registry';
import type { StatusStore } from '../state/status';
import type { TmuxClient } from '../tmux/client';
import { gatherModelInputs, registryUpdates } from './gather';

const GIT_TTL_MS = 10_000;
const PINNED_KEY = 'agentTmux.pinned';
export const BASES_KEY = 'agentTmux.bases';

export interface RefresherDeps {
  tmux: TmuxClient;
  status: StatusStore;
  registry: Registry;
  workspaceState: vscode.Memento;
  settings: () => Settings;
  log?: (msg: string) => void;
}

const EMPTY_MODEL: AppModel = {
  tmuxAvailable: true, serverRunning: false, sessions: [], restorable: [], repos: [], waitingCount: 0, otherWaitingCount: 0,
};

export class Refresher {
  private readonly emitter = new vscode.EventEmitter<AppModel>();
  readonly onDidChange: vscode.Event<AppModel> = this.emitter.event;
  /** Fires when git data was explicitly invalidated (refresh command, workspace folders), before the re-poll. */
  private readonly gitEmitter = new vscode.EventEmitter<void>();
  readonly onDidRefreshGit: vscode.Event<void> = this.gitEmitter.event;
  current: AppModel = EMPTY_MODEL;

  private readonly statusTracker = new StatusTracker();
  private readonly fallbackTracker = new FallbackTracker();
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private generation = 0;
  private inFlight: Promise<void> | undefined;
  private rerun = false;
  private repos: ModelInputs['repos'] = [];
  private gitFetchedAt = 0;
  private knownIds = new Set<string>();
  private statusPruned = false;
  private readonly loggedErrors = new Set<string>();
  private folderWatch: vscode.Disposable | undefined;

  constructor(private readonly deps: RefresherDeps) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    const gen = ++this.generation;
    this.folderWatch = vscode.workspace.onDidChangeWorkspaceFolders(() => void this.refreshGit());
    const loop = (): void => {
      void this.tick().finally(() => {
        if (this.running && gen === this.generation) this.timer = setTimeout(loop, this.deps.settings().pollIntervalMs);
      });
    };
    loop();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.folderWatch?.dispose();
    this.folderWatch = undefined;
  }

  /** Immediate refresh. If a poll is already in flight, one more runs right after it so no change is missed. */
  refreshNow(): Promise<void> {
    if (this.inFlight) {
      this.rerun = true;
      return this.inFlight;
    }
    return this.tick();
  }

  async refreshGit(): Promise<void> {
    this.gitFetchedAt = 0;
    this.gitEmitter.fire();
    await this.refreshNow();
  }

  pin(name: string): Promise<void> {
    return this.setPinned(name, true);
  }

  unpin(name: string): Promise<void> {
    return this.setPinned(name, false);
  }

  private async setPinned(name: string, on: boolean): Promise<void> {
    const set = new Set(this.pinned());
    if (on) set.add(name);
    else set.delete(name);
    await this.deps.workspaceState.update(PINNED_KEY, [...set]);
    await this.refreshNow();
  }

  private pinned(): string[] {
    return this.deps.workspaceState.get<string[]>(PINNED_KEY, []);
  }

  /** Polls never overlap: a tick is skipped (not queued) while the previous one runs. */
  private tick(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.poll()
      .catch((e) => this.logOnce(`refresh failed: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        this.inFlight = undefined;
        if (this.rerun) {
          this.rerun = false;
          void this.tick();
        }
      });
    return this.inFlight;
  }

  private logOnce(msg: string): void {
    if (this.loggedErrors.has(msg)) return;
    this.loggedErrors.add(msg);
    this.deps.log?.(msg);
  }

  private async fetchRepos(): Promise<ModelInputs['repos']> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const roots = new Set<string>();
    for (const f of folders) {
      const root = await repoRootOf(f.uri.fsPath);
      if (root) roots.add(root);
    }
    const repos: ModelInputs['repos'] = [];
    const baseOverrides = this.deps.workspaceState.get<Record<string, string>>(BASES_KEY, {});
    for (const root of roots) {
      try {
        const [worktrees, base] = await Promise.all([listWorktrees(root), defaultBranch(root)]);
        repos.push({ root, worktrees, defaultBase: base, baseOverrides });
      } catch (e) {
        this.logOnce(`git data for ${root} unavailable: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return repos;
  }

  private async poll(): Promise<void> {
    const settings = this.deps.settings();
    if (Date.now() - this.gitFetchedAt >= GIT_TTL_MS) {
      this.repos = await this.fetchRepos();
      this.gitFetchedAt = Date.now();
    }
    const providers = mergeProviders(BUILTIN_PROVIDERS, settings.providers);
    const gathered = await gatherModelInputs({
      tmux: this.deps.tmux,
      status: this.deps.status,
      registry: this.deps.registry,
      fallback: this.fallbackTracker,
      providers,
      repos: this.repos,
      onBadPattern: (id, pattern) => this.logOnce(`provider ${id}: invalid waiting pattern ${JSON.stringify(pattern)} ignored`),
    });

    const liveIds = new Set(gathered.snapshot.sessions.flatMap((s) => (s.tags ? [s.tags.id] : [])));
    for (const id of this.knownIds) {
      if (!liveIds.has(id)) {
        this.statusTracker.forget(id);
        this.fallbackTracker.forget(id);
      }
    }
    this.knownIds = liveIds;

    this.current = buildAppModel({
      ...gathered,
      pinned: new Set(this.pinned()),
      now: Date.now(),
      silenceMs: settings.silenceSeconds * 1000,
      includeUnrelatedInCounts: settings.includeUnrelated,
      statusTracker: this.statusTracker,
    });

    for (const e of registryUpdates(gathered.snapshot.sessions, gathered.registry)) {
      await this.deps.registry.put(e).catch((err) => this.logOnce(`registry write failed: ${String(err)}`));
    }
    if (!this.statusPruned && gathered.tmuxAvailable) {
      this.statusPruned = true;
      await this.pruneStatus(liveIds, gathered.registry.map((e) => e.id));
    }
    this.emitter.fire(this.current);
  }

  /** Once per start: status/ack files for sessions that are neither live nor in the registry are leftovers. */
  private async pruneStatus(liveIds: Set<string>, registryIds: string[]): Promise<void> {
    try {
      const keep = new Set([...liveIds, ...registryIds]);
      for (const id of await this.deps.status.listIds()) {
        if (!keep.has(id)) await this.deps.status.remove(id);
      }
    } catch (e) {
      this.logOnce(`status pruning failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
