import type { Provider } from '../config/providers';
import type { ModelInputs } from '../model/buildModel';
import type { FallbackSignal, FallbackTracker } from '../model/status';
import type { RegistryEntry, StatusRecord } from '../model/types';
import type { Registry } from '../state/registry';
import type { StatusStore } from '../state/status';
import { TmuxNotFoundError, type TmuxClient } from '../tmux/client';
import type { TmuxSession, TmuxSnapshot } from '../tmux/types';

export type GatheredInputs = Omit<ModelInputs, 'pinned' | 'now' | 'silenceMs' | 'includeUnrelatedInCounts' | 'statusTracker'>;

export interface GatherDeps {
  tmux: TmuxClient;
  status: StatusStore;
  registry: Registry;
  fallback: FallbackTracker;
  providers: Provider[];
  repos: ModelInputs['repos'];
  /** Called for each uncompilable waiting pattern (the caller de-duplicates logging). */
  onBadPattern?: (providerId: string, pattern: string) => void;
}

const FALLBACK_CAPTURE_LINES = 40;

function compile(p: Provider | undefined, sources: string[] | undefined, onBad?: GatherDeps['onBadPattern']): RegExp[] {
  const out: RegExp[] = [];
  for (const src of sources ?? []) {
    try {
      out.push(new RegExp(src));
    } catch {
      onBad?.(p!.id, src);
    }
  }
  return out;
}

export async function gatherModelInputs(d: GatherDeps): Promise<GatheredInputs> {
  const empty: TmuxSnapshot = { serverRunning: false, sessions: [], windows: [], panes: [] };
  const registry = await d.registry.list();
  let snapshot: TmuxSnapshot;
  try {
    snapshot = await d.tmux.snapshot();
  } catch (e) {
    if (e instanceof TmuxNotFoundError) {
      return { tmuxAvailable: false, snapshot: empty, hooks: new Map(), acks: new Map(), fallback: new Map(), registry, repos: d.repos, providers: d.providers };
    }
    throw e;
  }

  const hooks = new Map<string, StatusRecord>();
  const acks = new Map<string, number>();
  const fallback = new Map<string, FallbackSignal>();
  const now = Date.now();
  const providers = new Map(d.providers.map((p) => [p.id, p]));

  await Promise.all(
    snapshot.sessions.map(async (s) => {
      const tags = s.tags;
      if (!tags || s.isView) return;
      const [hook, ack] = await Promise.all([d.status.read(tags.id), d.status.readAck(tags.id)]);
      if (hook) hooks.set(tags.id, hook);
      if (ack !== null) acks.set(tags.id, ack);

      const agentPane = snapshot.panes.find((p) => p.sessionId === s.id && p.isAgent);
      if (!agentPane || agentPane.dead) return;
      let capture: string;
      try {
        capture = await d.tmux.capturePane(agentPane.id, FALLBACK_CAPTURE_LINES);
      } catch {
        return; // pane vanished between snapshot and capture
      }
      const win = snapshot.windows.find((w) => w.id === agentPane.windowId);
      const bell = !!win?.bell;
      const activityMs = win ? win.activity * 1000 : undefined;
      const provider = providers.get(tags.provider);
      fallback.set(tags.id, d.fallback.observe(tags.id, {
        capture, bell, now, activityMs,
        patterns: compile(provider, provider?.waitingPatterns, d.onBadPattern),
        workingPatterns: compile(provider, provider?.workingPatterns, d.onBadPattern),
      }));
    }),
  );

  return { tmuxAvailable: true, snapshot, hooks, acks, fallback, registry, repos: d.repos, providers: d.providers };
}

/** tmux wins: entries whose live session differs in name/worktree/branch/base, updated from tmux. */
export function registryUpdates(live: TmuxSession[], entries: RegistryEntry[]): RegistryEntry[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const out: RegistryEntry[] = [];
  const counts = new Map<string, number>();
  for (const s of live) if (!s.isView && s.tags) counts.set(s.tags.id, (counts.get(s.tags.id) ?? 0) + 1);
  for (const s of live) {
    if (s.isView || (s.tags && counts.get(s.tags.id)! > 1)) continue;
    const e = s.tags ? byId.get(s.tags.id) : undefined;
    if (!s.tags || !e) continue;
    if (e.sessionName !== s.name || e.worktree !== s.tags.worktree || e.branch !== s.tags.branch || e.base !== s.tags.base) {
      out.push({ ...e, sessionName: s.name, worktree: s.tags.worktree, branch: s.tags.branch, base: s.tags.base });
    }
  }
  return out;
}
