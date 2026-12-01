import type { SessionView } from './types';

/** Same predicate as AppModel.waitingCount. */
export function countsAsWaiting(s: SessionView, includeUnrelated: boolean): boolean {
  return s.waiting && (s.related || includeUnrelated);
}

/** Key for the seen-map: the corral id when managed, else the tmux session id. */
export const attentionKey = (s: SessionView): string => s.session.tags?.id ?? s.session.id;

export interface AttentionPlan {
  /** Sessions that newly entered a waiting state and deserve a notification. */
  notify: SessionView[];
  /** Waiting key -> statusSince, to pass as `prev` next time (null until seeded). */
  seen: Map<string, number> | null;
}

/**
 * `prev === null` means no model has seeded yet: seed only.
 * `usable` is false when tmux is unavailable or no server is running; such a model says
 * nothing about waiting sessions, so prev is kept as-is (no clearing, no seeding).
 */
export function planAttention(
  sessions: SessionView[],
  prev: Map<string, number> | null,
  includeUnrelated: boolean,
  usable = true,
): AttentionPlan {
  if (!usable) return { notify: [], seen: prev };
  const seen = new Map<string, number>();
  const notify: SessionView[] = [];
  for (const s of sessions) {
    if (!countsAsWaiting(s, includeUnrelated)) continue;
    const key = attentionKey(s);
    seen.set(key, s.statusSince);
    // A changed statusSince is a new waiting episode (e.g. needs-attention then finished): notify again.
    if (prev !== null && prev.get(key) !== s.statusSince) notify.push(s);
  }
  return { notify, seen };
}
