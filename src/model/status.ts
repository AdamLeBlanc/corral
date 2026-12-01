import { createHash } from 'node:crypto';
import type { AgentStatus, StatusRecord } from './types';

export interface FallbackSignal {
  matchedWaiting: boolean;
  bell: boolean;
  lastChange: number;
}

const TAIL_LINES = 15;

export class FallbackTracker {
  private last = new Map<string, { hash: string; lastChange: number }>();

  observe(key: string, o: { capture: string; bell: boolean; now: number; patterns: RegExp[] }): FallbackSignal {
    const hash = createHash('sha1').update(o.capture).digest('hex');
    const prev = this.last.get(key);
    const lastChange = prev && prev.hash === hash ? prev.lastChange : o.now;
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
    if (i.fallback && i.fallback.lastChange > i.hook.ts + 2000) return 'working';
    return i.hook.status;
  }
  if (i.fallback) return i.now - i.fallback.lastChange < i.silenceMs ? 'working' : 'idle';
  return 'unknown';
}

export class StatusTracker {
  private last = new Map<string, { status: AgentStatus; since: number }>();

  /** Pass hookTs only when status equals the hook's status; it then anchors `since`. */
  update(key: string, status: AgentStatus, now: number, hookTs?: number): { since: number; changed: boolean; previous: AgentStatus | null } {
    const prev = this.last.get(key) ?? null;
    const same = prev !== null && prev.status === status;
    const since = hookTs !== undefined ? hookTs : same ? prev.since : now;
    this.last.set(key, { status, since });
    return { since, changed: prev !== null && !same, previous: prev?.status ?? null };
  }

  forget(key: string): void {
    this.last.delete(key);
  }
}

export function isWaiting(status: AgentStatus, since: number, ackTs: number | null): boolean {
  return (status === 'needs-attention' || status === 'idle') && (ackTs ?? 0) < since;
}
