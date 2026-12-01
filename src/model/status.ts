import { createHash } from 'node:crypto';
import type { AgentStatus, StatusRecord } from './types';

export interface FallbackSignal {
  matchedWaiting: boolean;
  bell: boolean;
  lastChange: number;
}

const TAIL_LINES = 15;

/** Trailing whitespace and trailing blank lines are cursor/redraw noise, not output. */
function normalizeCapture(capture: string): string {
  return capture.split('\n').map((l) => l.trimEnd()).join('\n').replace(/\n+$/, '');
}

export class FallbackTracker {
  private last = new Map<string, { hash: string; lastChange: number }>();

  /**
   * `activityMs` is the agent window's last activity (window_activity * 1000). It seeds lastChange on the
   * first observation, so a fresh tracker (reload, new window) doesn't mistake old output for new.
   */
  observe(key: string, o: { capture: string; bell: boolean; now: number; activityMs?: number; patterns: RegExp[] }): FallbackSignal {
    const hash = createHash('sha1').update(normalizeCapture(o.capture)).digest('hex');
    const prev = this.last.get(key);
    const lastChange = !prev ? (o.activityMs ?? 0) : prev.hash === hash ? prev.lastChange : o.now;
    this.last.set(key, { hash, lastChange });
    const tail = o.capture.split('\n').filter((l) => l.trim() !== '').slice(-TAIL_LINES).join('\n');
    return { matchedWaiting: o.patterns.some((p) => p.test(tail)), bell: o.bell, lastChange };
  }

  forget(key: string): void {
    this.last.delete(key);
  }
}

export function resolveStatus(i: {
  hook: StatusRecord | null;
  fallback: FallbackSignal | null;
  agentPaneDead: boolean;
  now: number;
  silenceMs: number;
}): AgentStatus {
  if (i.agentPaneDead) return 'exited';
  if (i.fallback?.matchedWaiting || i.fallback?.bell) return 'needs-attention';
  if (i.hook) {
    if (i.hook.status === 'working') return 'working';
    // Output after the hook means the agent is busy again, but only while that output is fresh.
    const fb = i.fallback;
    if (fb && fb.lastChange > i.hook.ts + 2000 && i.now - fb.lastChange < i.silenceMs) return 'working';
    return i.hook.status;
  }
  if (i.fallback) return i.now - i.fallback.lastChange < i.silenceMs ? 'working' : 'idle';
  return 'unknown';
}

export class StatusTracker {
  private last = new Map<string, { status: AgentStatus; since: number }>();

  /**
   * `sinceHint` anchors `since` when the status has a stable origin: the hook's ts when status equals the
   * hook's status, or lastChange + silenceMs for silence-derived idle. Otherwise since is when it was first seen.
   */
  update(key: string, status: AgentStatus, now: number, sinceHint?: number): { since: number; changed: boolean; previous: AgentStatus | null } {
    const prev = this.last.get(key) ?? null;
    const same = prev !== null && prev.status === status;
    const since = sinceHint !== undefined ? sinceHint : same ? prev.since : now;
    this.last.set(key, { status, since });
    return { since, changed: prev !== null && !same, previous: prev?.status ?? null };
  }

  forget(key: string): void {
    this.last.delete(key);
  }
}

/** Stable `since` for the status resolveStatus returned, when it has one (see StatusTracker.update). */
export function sinceHint(i: { status: AgentStatus; hook: StatusRecord | null; fallback: FallbackSignal | null; silenceMs: number }): number | undefined {
  if (i.hook) return i.hook.status === i.status ? i.hook.ts : undefined;
  if (i.status === 'idle' && i.fallback) return i.fallback.lastChange + i.silenceMs;
  return undefined;
}

export function isWaiting(status: AgentStatus, since: number, ackTs: number | null): boolean {
  return (status === 'needs-attention' || status === 'idle') && (ackTs ?? 0) < since;
}
