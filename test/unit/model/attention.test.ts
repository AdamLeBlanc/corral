import { describe, expect, it } from 'vitest';
import { countsAsWaiting, planAttention } from '../../../src/model/attention';
import type { SessionView } from '../../../src/model/types';

const sv = (id: string, o: Partial<SessionView> = {}): SessionView => ({
  session: {
    id: `$${id}`, name: id, path: '/x', attached: 0, activity: 0, isView: false,
    tags: { id } as never,
  },
  windows: [], managed: true, related: true, pinned: false, status: 'needs-attention', statusSince: 1,
  waiting: true, agentPaneId: null, ...o,
});

describe('countsAsWaiting', () => {
  it('requires waiting and related (or includeUnrelated)', () => {
    expect(countsAsWaiting(sv('a'), false)).toBe(true);
    expect(countsAsWaiting(sv('a', { waiting: false }), false)).toBe(false);
    expect(countsAsWaiting(sv('a', { related: false }), false)).toBe(false);
    expect(countsAsWaiting(sv('a', { related: false }), true)).toBe(true);
  });
});

describe('planAttention', () => {
  it('first model only seeds', () => {
    const r = planAttention([sv('a', { statusSince: 5 })], null, false);
    expect(r.notify).toEqual([]);
    expect([...r.seen!]).toEqual([['a', 5]]);
  });
  it('notifies on new waiting, once per since', () => {
    const a = sv('a', { statusSince: 5 });
    const r1 = planAttention([a], new Map(), false);
    expect(r1.notify).toEqual([a]);
    expect(planAttention([a], r1.seen, false).notify).toEqual([]);
  });
  it('notifies again when since changes', () => {
    const r = planAttention([sv('a', { statusSince: 9 })], new Map([['a', 5]]), false);
    expect(r.notify).toHaveLength(1);
  });
  it('notifies again for a new waiting episode: needs-attention then finished', () => {
    const r1 = planAttention([sv('a', { statusSince: 5, status: 'needs-attention' })], new Map(), false);
    const done = sv('a', { statusSince: 9, status: 'idle' });
    expect(planAttention([done], r1.seen, false).notify).toEqual([done]);
  });
  it('unavailable model: first one is not the seeding model, keeps prev untouched', () => {
    const r = planAttention([], null, false, false);
    expect(r.notify).toEqual([]);
    expect(r.seen).toBeNull();
    const a = sv('a', { statusSince: 5 });
    expect(planAttention([a], r.seen, false).notify).toEqual([]);
  });
  it('available -> unavailable -> available does not re-notify', () => {
    const a = sv('a', { statusSince: 5 });
    const r1 = planAttention([a], new Map(), false);
    const r2 = planAttention([], r1.seen, false, false);
    expect(r2.seen).toBe(r1.seen);
    expect(planAttention([a], r2.seen, false).notify).toEqual([]);
  });
  it('drops sessions that stopped waiting, so a later transition notifies', () => {
    const r = planAttention([sv('a', { waiting: false })], new Map([['a', 5]]), false);
    expect(r.seen!.size).toBe(0);
    expect(planAttention([sv('a', { statusSince: 5 })], r.seen, false).notify).toHaveLength(1);
  });
  it('ignores unrelated unless includeUnrelated', () => {
    const u = sv('u', { related: false });
    expect(planAttention([u], new Map(), false).notify).toEqual([]);
    expect(planAttention([u], new Map(), true).notify).toEqual([u]);
  });
});
