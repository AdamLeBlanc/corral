import type { Provider } from '../config/providers';
import type { Worktree } from '../git/worktrees';
import type { TmuxSnapshot } from '../tmux/types';
import { gpuSummary } from '../env/gpu';
import { isRelated } from './relatedness';
import { isWaiting, resolveStatus, sinceHint, type FallbackSignal, type StatusTracker } from './status';
import type { AppModel, RegistryEntry, RepoView, SessionView, StatusRecord, WorktreeState, WorktreeView } from './types';

export interface ModelInputs {
  tmuxAvailable: boolean;
  snapshot: TmuxSnapshot;
  /** hooks, acks and fallback are keyed by the session's corral id (tags.id). */
  hooks: Map<string, StatusRecord>;
  acks: Map<string, number>;
  fallback: Map<string, FallbackSignal>;
  registry: RegistryEntry[];
  repos: { root: string; worktrees: Worktree[]; defaultBase: string; /** per-worktree base chosen for worktrees without sessions (path → ref); beats defaultBase */ baseOverrides?: Record<string, string> }[];
  pinned: Set<string>;
  providers: Provider[];
  now: number;
  silenceMs: number;
  includeUnrelatedInCounts: boolean;
  statusTracker: StatusTracker;
}

export function buildAppModel(i: ModelInputs): AppModel {
  const roots = i.repos.flatMap((r) => [r.root, ...r.worktrees.map((w) => w.path)]);

  const sessions: SessionView[] = i.snapshot.sessions
    .filter((s) => !s.isView)
    .map((session) => {
      const panes = i.snapshot.panes.filter((p) => p.sessionId === session.id);
      const windows = i.snapshot.windows
        .filter((w) => w.sessionId === session.id)
        .map((w) => ({ ...w, panes: panes.filter((p) => p.windowId === w.id) }));
      const agentPane = panes.find((p) => p.isAgent) ?? null;
      const id = session.tags?.id;
      let status: SessionView['status'] = 'unknown';
      let statusSince = i.now;
      let waiting = false;
      if (id !== undefined) {
        const hook = i.hooks.get(id) ?? null;
        const fallback = i.fallback.get(id) ?? null;
        const hooksReportWorking = session.tags?.hooks === 'claude-settings';
        status = agentPane
          ? resolveStatus({ hook, fallback, agentPaneDead: agentPane.dead, now: i.now, silenceMs: i.silenceMs, hooksReportWorking })
          : 'exited';
        statusSince = i.statusTracker.update(id, status, i.now, sinceHint({ status, hook, fallback, silenceMs: i.silenceMs, hooksReportWorking })).since;
        waiting = isWaiting(status, statusSince, i.acks.get(id) ?? null);
      }
      return {
        session,
        windows,
        managed: id !== undefined,
        related: i.pinned.has(session.name) || isRelated(session, panes, roots),
        pinned: i.pinned.has(session.name),
        status,
        statusSince,
        waiting,
        agentPaneId: agentPane?.id ?? null,
        gpu: id !== undefined ? gpuSummary(i.registry.find((e) => e.id === id)?.env ?? {}) : undefined,
      };
    });

  sessions.sort((a, b) => {
    if (a.waiting !== b.waiting) return a.waiting ? -1 : 1;
    if (a.waiting && a.statusSince !== b.statusSince) return a.statusSince - b.statusSince;
    if (a.managed !== b.managed) return a.managed ? -1 : 1;
    return a.session.name.localeCompare(b.session.name);
  });

  const liveIds = new Set(sessions.flatMap((s) => (s.session.tags ? [s.session.tags.id] : [])));

  const repos: RepoView[] = i.repos.map((r) => ({
    root: r.root,
    worktrees: r.worktrees.map((worktree): WorktreeView => {
      const wsessions = sessions.filter((s) => s.session.tags?.worktree === worktree.path);
      const registry = i.registry.filter((e) => e.worktree === worktree.path);
      let state: WorktreeState;
      if (worktree.isMain) state = 'main';
      else if (wsessions.length > 0) state = 'active';
      else if (registry.some((e) => !liveIds.has(e.id))) state = 'restorable';
      else state = 'orphaned';
      const base = wsessions[0]?.session.tags?.base ?? registry[0]?.base ?? r.baseOverrides?.[worktree.path] ?? r.defaultBase;
      return { repo: r.root, worktree, state, sessions: wsessions, registry, base };
    }),
  }));

  const listed = new Map(i.repos.map((r) => [r.root, new Map(r.worktrees.map((w) => [w.path, w]))]));
  const restorable = i.registry.filter((e) => {
    if (liveIds.has(e.id)) return false;
    const w = listed.get(e.repo)?.get(e.worktree);
    return !!w && !w.prunable;
  });

  const waiting = sessions.filter((s) => s.waiting);
  return {
    tmuxAvailable: i.tmuxAvailable,
    serverRunning: i.snapshot.serverRunning,
    sessions,
    restorable,
    repos,
    waitingCount: waiting.filter((s) => s.related || i.includeUnrelatedInCounts).length,
    otherWaitingCount: waiting.filter((s) => !s.related).length,
  };
}
