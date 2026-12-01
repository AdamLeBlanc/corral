import { describe, expect, it } from 'vitest';
import { FallbackTracker, StatusTracker, isWaiting, resolveStatus, sinceHint } from '../../../src/model/status';
import type { StatusRecord } from '../../../src/model/types';

const hook = (status: StatusRecord['status'], ts: number): StatusRecord => ({ status, provider: 'claude', ts, source: 'hook' });
const base = { agentPaneDead: false, now: 100000, silenceMs: 20000 };

describe('resolveStatus', () => {
  it('dead pane is exited even with working hook', () => {
    expect(resolveStatus({ ...base, hook: hook('working', 1), fallback: null, agentPaneDead: true })).toBe('exited');
  });
  it('pattern match overrides working hook', () => {
    const fallback = { matchedWaiting: true, bell: false, lastChange: 0 };
    expect(resolveStatus({ ...base, hook: hook('working', 1), fallback })).toBe('needs-attention');
  });
  it('bell means needs-attention', () => {
    const fallback = { matchedWaiting: false, bell: true, lastChange: 0 };
    expect(resolveStatus({ ...base, hook: null, fallback })).toBe('needs-attention');
  });
  it('idle hook stays idle unless output changed after it, and only while that change is fresh', () => {
    const f = (lastChange: number) => ({ matchedWaiting: false, bell: false, lastChange });
    expect(resolveStatus({ ...base, hook: hook('idle', 1000), fallback: f(1500) })).toBe('idle');
    expect(resolveStatus({ ...base, hook: hook('idle', 1000), fallback: f(90000) })).toBe('working');
    // The override expires after silenceMs without further change: back to the hook status.
    expect(resolveStatus({ ...base, hook: hook('idle', 1000), fallback: f(4000) })).toBe('idle');
    expect(resolveStatus({ ...base, hook: hook('idle', 1000), fallback: f(80000) })).toBe('idle');
  });
  it('a session whose hooks report working is idle until its first hook, whatever its output', () => {
    const f = (o = {}) => ({ matchedWaiting: false, bell: false, lastChange: 99000, ...o });
    expect(resolveStatus({ ...base, hook: null, fallback: f(), hooksReportWorking: true })).toBe('idle');
    expect(resolveStatus({ ...base, hook: null, fallback: f({ matchedWaiting: true }), hooksReportWorking: true })).toBe('needs-attention');
    expect(resolveStatus({ ...base, hook: null, fallback: f(), hooksReportWorking: false })).toBe('working');
    // Never prompted: idle, but not waiting on the user (since 0 predates any ack, including none).
    const since = sinceHint({ status: 'idle', hook: null, fallback: f(), silenceMs: 20000, hooksReportWorking: true });
    expect(since).toBe(0);
    expect(isWaiting('idle', since!, null)).toBe(false);
  });
  it('with working patterns, status follows the working line instead of output changes', () => {
    const f = (matchedWorking: boolean, o = {}) => ({ matchedWaiting: false, bell: false, lastChange: 99000, matchedWorking, ...o });
    expect(resolveStatus({ ...base, hook: null, fallback: f(false) })).toBe('idle');
    expect(resolveStatus({ ...base, hook: null, fallback: f(true, { lastChange: 0 }) })).toBe('working');
    // After a finished turn (idle hook), a fresh prompt shows the working line again.
    expect(resolveStatus({ ...base, hook: hook('idle', 1000), fallback: f(true) })).toBe('working');
    expect(resolveStatus({ ...base, hook: hook('idle', 1000), fallback: f(false) })).toBe('idle');
    expect(resolveStatus({ ...base, hook: null, fallback: f(true, { matchedWaiting: true }) })).toBe('needs-attention');
    // Never prompted: idle but not waiting.
    const since = sinceHint({ status: 'idle', hook: null, fallback: f(false), silenceMs: 20000 });
    expect(isWaiting('idle', since!, null)).toBe(false);
  });
  it('hook only returns hook status', () => {
    expect(resolveStatus({ ...base, hook: hook('idle', 1000), fallback: null })).toBe('idle');
  });
  it('no hook uses silence', () => {
    const f = (lastChange: number) => ({ matchedWaiting: false, bell: false, lastChange });
    expect(resolveStatus({ ...base, hook: null, fallback: f(95000) })).toBe('working');
    expect(resolveStatus({ ...base, hook: null, fallback: f(70000) })).toBe('idle');
  });
  it('nothing is unknown', () => {
    expect(resolveStatus({ ...base, hook: null, fallback: null })).toBe('unknown');
  });
});

describe('FallbackTracker', () => {
  const pats = [/Allow command\?/];
  it('seeds lastChange from window activity on first observation, then tracks capture changes', () => {
    const t = new FallbackTracker();
    expect(t.observe('k', { capture: 'a', bell: false, now: 10, activityMs: 5, patterns: pats }).lastChange).toBe(5);
    expect(t.observe('k', { capture: 'a', bell: false, now: 20, activityMs: 15, patterns: pats }).lastChange).toBe(5);
    expect(t.observe('k', { capture: 'b', bell: false, now: 30, activityMs: 25, patterns: pats }).lastChange).toBe(30);
    t.forget('k');
    expect(t.observe('k', { capture: 'b', bell: false, now: 40, activityMs: 35, patterns: pats }).lastChange).toBe(35);
    t.forget('k');
    expect(t.observe('k', { capture: 'b', bell: false, now: 50, patterns: pats }).lastChange).toBe(0);
  });
  it('ignores trailing whitespace and trailing blank lines when detecting changes', () => {
    const t = new FallbackTracker();
    t.observe('k', { capture: 'hello\n> ', bell: false, now: 10, activityMs: 1, patterns: pats });
    expect(t.observe('k', { capture: 'hello  \n>\n\n   \n', bell: false, now: 20, patterns: pats }).lastChange).toBe(1);
    expect(t.observe('k', { capture: 'hello\n> draft', bell: false, now: 30, patterns: pats }).lastChange).toBe(30);
  });
  it('reports matchedWorking only when working patterns are given', () => {
    const t = new FallbackTracker();
    const working = [/esc to interrupt/];
    expect(t.observe('a', { capture: '• Working (3s • esc to interrupt)\n› Ask', bell: false, now: 1, patterns: pats, workingPatterns: working }).matchedWorking).toBe(true);
    expect(t.observe('b', { capture: '› Ask Codex', bell: false, now: 1, patterns: pats, workingPatterns: working }).matchedWorking).toBe(false);
    expect(t.observe('c', { capture: 'esc to interrupt', bell: false, now: 1, patterns: pats }).matchedWorking).toBeUndefined();
  });
  it('matches only within the last 15 non-empty lines', () => {
    const t = new FallbackTracker();
    const filler = Array.from({ length: 15 }, (_, i) => `line ${i}`);
    const near = ['Allow command?', ...filler.slice(1)].join('\n\n');
    const far = ['Allow command?', ...filler].join('\n');
    expect(t.observe('a', { capture: near, bell: false, now: 1, patterns: pats }).matchedWaiting).toBe(true);
    expect(t.observe('b', { capture: far, bell: false, now: 1, patterns: pats }).matchedWaiting).toBe(false);
  });
});

describe('StatusTracker', () => {
  it('a sinceHint anchors since for any status', () => {
    const t = new StatusTracker();
    expect(t.update('k', 'idle', 50000, 30000).since).toBe(30000);
    expect(t.update('k', 'idle', 60000, 30000)).toEqual({ since: 30000, changed: false, previous: 'idle' });
  });
  it('uses hookTs for since and reports transitions', () => {
    const t = new StatusTracker();
    expect(t.update('k', 'idle', 5000, 1000)).toEqual({ since: 1000, changed: false, previous: null });
    expect(t.update('k', 'working', 6000)).toEqual({ since: 6000, changed: true, previous: 'idle' });
    expect(t.update('k', 'working', 7000)).toEqual({ since: 6000, changed: false, previous: 'working' });
  });
});

describe('isWaiting', () => {
  it.each([
    ['idle', 100, 50, true],
    ['idle', 100, 150, false],
    ['working', 100, null, false],
    ['needs-attention', 100, null, true],
    ['exited', 100, null, false],
  ] as const)('%s since %i ack %s -> %s', (s, since, ack, want) => {
    expect(isWaiting(s, since, ack)).toBe(want);
  });
});
