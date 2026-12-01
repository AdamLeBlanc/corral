import { describe, expect, it } from 'vitest';
import { buildSessionsRoot, otherLabel, pickNextWaiting, sessionsChildren } from '../../../src/model/sessionsTree';
import type { AppModel, RegistryEntry, SessionView, WindowView } from '../../../src/model/types';
import type { TmuxPane } from '../../../src/tmux/types';

const pane = (n: number): TmuxPane => ({
  id: `%${n}`, windowId: '@1', sessionId: '$1', index: n, active: true, currentCommand: 'bash',
  currentPath: '/x', dead: false, deadStatus: null, zoomed: false, isAgent: false,
});
const win = (index: number, panes: TmuxPane[] = []): WindowView => ({
  id: `@${index}`, sessionId: '$1', index, name: `w${index}`, active: false, bell: false, activity: 0, panes,
});
const sv = (name: string, o: Partial<SessionView> = {}): SessionView => ({
  session: { id: `$${name}`, name, path: '/x', attached: 0, activity: 0, tags: null, isView: false },
  windows: [], managed: false, related: true, pinned: false, status: 'unknown', statusSince: 0,
  waiting: false, agentPaneId: null, ...o,
});
const entry: RegistryEntry = {
  id: 'e1', sessionName: 'e1', provider: 'claude', worktree: '/w', repo: '/r', branch: 'b', base: 'main', env: {}, createdAt: 0,
};
const model = (o: Partial<AppModel> = {}): AppModel => ({
  tmuxAvailable: true, serverRunning: true, sessions: [], restorable: [], repos: [], waitingCount: 0, otherWaitingCount: 0, ...o,
});

describe('sessions tree', () => {
  it('orders related sessions, restorable, other', () => {
    const m = model({
      sessions: [
        sv('a'), sv('b'),
        sv('u1', { related: false }), sv('u2', { related: false, waiting: true }), sv('u3', { related: false }),
      ],
      restorable: [entry],
    });
    const root = buildSessionsRoot(m);
    expect(root.map((n) => n.kind)).toEqual(['session', 'session', 'restorable', 'other']);
    expect(otherLabel(root[3])).toBe('Other tmux sessions (3) · 1 waiting');
  });

  it('omits restorable and other when empty; label without waiting', () => {
    expect(buildSessionsRoot(model({ sessions: [sv('a')] })).map((n) => n.kind)).toEqual(['session']);
    const root = buildSessionsRoot(model({ sessions: [sv('u', { related: false })] }));
    expect(otherLabel(root[0])).toBe('Other tmux sessions (1)');
  });

  it('children: windows in index order, then panes', () => {
    const s = sv('a', { windows: [win(2), win(1, [pane(1), pane(2)])] });
    const wins = sessionsChildren({ kind: 'session', s });
    expect(wins.map((n) => (n.kind === 'window' ? n.w.index : -1))).toEqual([1, 2]);
    const panes = sessionsChildren(wins[0]);
    expect(panes.map((n) => n.kind)).toEqual(['pane', 'pane']);
    expect(sessionsChildren(panes[0])).toEqual([]);
  });

  it('children of restorable and other', () => {
    expect(sessionsChildren({ kind: 'restorable', entries: [entry] })).toEqual([{ kind: 'restorableEntry', e: entry }]);
    const u = sv('u', { related: false });
    expect(sessionsChildren({ kind: 'other', sessions: [u], waiting: 0 })).toEqual([{ kind: 'session', s: u }]);
  });

  it('tmux unavailable and no server', () => {
    expect(buildSessionsRoot(model({ tmuxAvailable: false }))).toEqual([
      { kind: 'empty', message: 'tmux not found — install tmux or set agentTmux.tmuxPath' },
    ]);
    expect(buildSessionsRoot(model({ serverRunning: false }))).toEqual([{ kind: 'empty', message: 'No tmux server running' }]);
    expect(buildSessionsRoot(model({ serverRunning: false, restorable: [entry] })).map((n) => n.kind)).toEqual(['restorable']);
  });
});

describe('pickNextWaiting', () => {
  const w = (name: string, since: number, o: Partial<SessionView> = {}): SessionView =>
    sv(name, { waiting: true, statusSince: since, ...o });
  const A = w('A', 10);
  const B = w('B', 20);
  const C = w('C', 30);
  const D = sv('D');
  const all = [C, D, A, B];

  it('picks the oldest, then cycles', () => {
    expect(pickNextWaiting(all, null)).toBe(A);
    expect(pickNextWaiting(all, A.session.id)).toBe(B);
    expect(pickNextWaiting(all, C.session.id)).toBe(A);
  });
  it('restarts when lastId is no longer waiting', () => {
    expect(pickNextWaiting(all, D.session.id)).toBe(A);
  });
  it('skips unrelated unless includeUnrelated', () => {
    const U = w('U', 5, { related: false });
    expect(pickNextWaiting([U, A], null)).toBe(A);
    expect(pickNextWaiting([U, A], null, true)).toBe(U);
  });
  it('returns null when none waiting', () => {
    expect(pickNextWaiting([D, w('U', 1, { related: false })], null)).toBeNull();
  });
});
