import type { SessionView } from './types';

/** Same predicate as AppModel.waitingCount. */
export function countsAsWaiting(s: SessionView, includeUnrelated: boolean): boolean {
  return s.waiting && (s.related || includeUnrelated);
}

/** Key for the seen-map: the atm id when managed, else the tmux session id. */
export const attentionKey = (s: SessionView): string => s.session.tags?.id ?? s.session.id;

export interface AttentionPlan {
  /** Sessions that newly entered a waiting state and deserve a notification. */
  notify: SessionView[];
  /** Waiting key -> statusSince, to pass as `prev` next time. */
  seen: Map<string, number>;
}

/** `prev === null` means this is the first model after activation: seed only. */
export function planAttention(sessions: SessionView[], prev: Map<string, number> | null, includeUnrelated: boolean): AttentionPlan {
  const seen = new Map<string, number>();
  const notify: SessionView[] = [];
  for (const s of sessions) {
    if (!countsAsWaiting(s, includeUnrelated)) continue;
    const key = attentionKey(s);
    seen.set(key, s.statusSince);
    if (prev !== null && prev.get(key) !== s.statusSince) notify.push(s);
  }
  return { notify, seen };
}
