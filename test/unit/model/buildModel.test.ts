import { describe, expect, it } from 'vitest';
import { buildAppModel, type ModelInputs } from '../../../src/model/buildModel';
import { StatusTracker } from '../../../src/model/status';
import { BUILTIN_PROVIDERS } from '../../../src/config/providers';
import type { RegistryEntry, StatusRecord } from '../../../src/model/types';
import type { TmuxPane, TmuxSession, TmuxSnapshot } from '../../../src/tmux/types';
import type { Worktree } from '../../../src/git/worktrees';

const REPO = '/work/repo';
const wt = (path: string, o: Partial<Worktree> = {}): Worktree => ({ path, head: 'h', branch: 'b', isMain: false, prunable: false, ...o });
const managed = (n: number, worktree: string, o: Partial<TmuxSession> = {}): TmuxSession => ({
  id: `$${n}`, name: `s${n}`, path: worktree, attached: 0, activity: 0, isView: false,
  tags: { id: `id${n}`, provider: 'claude', worktree, repo: REPO, branch: 'b', base: 'dev' }, ...o,
});
const plain = (n: number, path: string): TmuxSession => ({ id: `$${n}`, name: `p${n}`, path, attached: 0, activity: 0, tags: null, isView: false });
const pane = (n: number, sessionId: string, o: Partial<TmuxPane> = {}): TmuxPane => ({
  id: `%${n}`, windowId: `@${n}`, sessionId, index: 0, active: true, currentCommand: 'claude',
  currentPath: '/x', dead: false, deadStatus: null, zoomed: false, isAgent: true, ...o,
});
const entry = (id: string, worktree: string, repo = REPO): RegistryEntry => ({
  id, sessionName: id, provider: 'claude', worktree, repo, branch: 'b', base: 'reg-base', env: {}, createdAt: 0,
});
const hook = (status: StatusRecord['status'], ts: number): StatusRecord => ({ status, provider: 'claude', ts, source: 'hook' });

function inputs(o: Partial<ModelInputs> & { sessions?: TmuxSession[]; panes?: TmuxPane[] } = {}): ModelInputs {
  const { sessions, panes, ...rest } = o;
  const snapshot: TmuxSnapshot = {
    serverRunning: true, sessions: sessions ?? [], panes: panes ?? [],
    windows: (panes ?? []).map((p) => ({ id: p.windowId, sessionId: p.sessionId, index: 0, name: 'w', active: true, bell: false })),
  };
  return {
    tmuxAvailable: true, snapshot, hooks: new Map(), acks: new Map(), fallback: new Map(), registry: [],
    repos: [{ root: REPO, worktrees: [wt(REPO, { isMain: true })], defaultBase: 'main' }],
    pinned: new Set(), providers: BUILTIN_PROVIDERS, now: 10000, silenceMs: 20000,
    includeUnrelatedInCounts: false, statusTracker: new StatusTracker(), ...rest,
  };
}

describe('buildAppModel', () => {
  it('base precedence: session tag, registry, per-worktree override, repo default', () => {
    const A = '/work/a';
    const B = '/work/b';
    const C = '/work/c';
    const m = buildAppModel(inputs({
      sessions: [managed(1, A)],
      registry: [entry('e1', B)],
      repos: [{
        root: REPO, defaultBase: 'main',
        worktrees: [wt(REPO, { isMain: true }), wt(A), wt(B), wt(C)],
        baseOverrides: { [A]: 'o-a', [B]: 'o-b', [C]: 'o-c' },
      }],
    }));
    const base = (p: string): string => m.repos[0].worktrees.find((w) => w.worktree.path === p)!.base;
    expect([base(A), base(B), base(C), base(REPO)]).toEqual(['dev', 'reg-base', 'o-c', 'main']);
  });

  it('pinned unrelated session is related; view sessions are absent', () => {
    const m = buildAppModel(inputs({
      sessions: [plain(1, '/elsewhere'), plain(2, '/elsewhere'), { ...plain(3, REPO), isView: true }],
      pinned: new Set(['p1']),
    }));
    expect(m.sessions.map((s) => [s.session.name, s.related])).toEqual([['p1', true], ['p2', false]]);
    expect(m.sessions[0].status).toBe('unknown');
    expect(m.sessions[0].waiting).toBe(false);
  });

  it('finds the agent pane by isAgent, not index', () => {
    const m = buildAppModel(inputs({
      sessions: [managed(1, REPO)],
      panes: [pane(1, '$1', { isAgent: false, index: 0 }), pane(2, '$1', { index: 1, windowId: '@1' })],
    }));
    expect(m.sessions[0].agentPaneId).toBe('%2');
    expect(m.sessions[0].windows[0].panes).toHaveLength(2);
  });

  it('managed session without agent pane is exited', () => {
    const m = buildAppModel(inputs({ sessions: [managed(1, REPO)], panes: [pane(1, '$1', { isAgent: false })] }));
    expect(m.sessions[0].agentPaneId).toBeNull();
    expect(m.sessions[0].status).toBe('exited');
  });

  it('waiting sorts before working; counts split related/unrelated', () => {
    const other = managed(3, '/other');
    other.tags!.repo = '/other';
    const sessions = [managed(1, REPO), managed(2, REPO), other];
    const panes = [pane(1, '$1'), pane(2, '$2'), pane(3, '$3', { currentPath: '/other' })];
    const hooks = new Map([['id1', hook('working', 100)], ['id2', hook('idle', 200)], ['id3', hook('idle', 300)]]);
    const m = buildAppModel(inputs({ sessions, panes, hooks }));
    expect(m.sessions.map((s) => s.session.name)).toEqual(['s2', 's3', 's1']);
    expect(m.waitingCount).toBe(1);
    expect(m.otherWaitingCount).toBe(1);
    const m2 = buildAppModel(inputs({ sessions, panes, hooks, includeUnrelatedInCounts: true }));
    expect(m2.waitingCount).toBe(2);
  });

  it('a fresh tracker honours a stored ack (reload)', () => {
    const m = buildAppModel(inputs({
      sessions: [managed(1, REPO)], panes: [pane(1, '$1')],
      hooks: new Map([['id1', hook('idle', 1000)]]), acks: new Map([['id1', 1500]]),
    }));
    expect(m.sessions[0].status).toBe('idle');
    expect(m.sessions[0].statusSince).toBe(1000);
    expect(m.sessions[0].waiting).toBe(false);
    expect(m.waitingCount).toBe(0);
  });

  it('assigns worktree states and bases; filters restorable', () => {
    const A = '/work/repo.worktrees/a', B = '/work/repo.worktrees/b', C = '/work/repo.worktrees/c', D = '/work/repo.worktrees/d';
    const m = buildAppModel(inputs({
      repos: [{ root: REPO, defaultBase: 'main', worktrees: [wt(REPO, { isMain: true }), wt(A), wt(B), wt(C), wt(D, { prunable: true })] }],
      sessions: [managed(1, A)], panes: [pane(1, '$1')],
      registry: [entry('id1', A), entry('r1', B), entry('r2', D), entry('r3', '/closed/wt', '/closed/repo'), entry('r4', '/gone')],
    }));
    const states = Object.fromEntries(m.repos[0].worktrees.map((w) => [w.worktree.path, w.state]));
    expect(states).toEqual({ [REPO]: 'main', [A]: 'active', [B]: 'restorable', [C]: 'orphaned', [D]: 'restorable' });
    const bases = Object.fromEntries(m.repos[0].worktrees.map((w) => [w.worktree.path, w.base]));
    expect(bases[A]).toBe('dev');
    expect(bases[B]).toBe('reg-base');
    expect(bases[C]).toBe('main');
    expect(m.restorable.map((e) => e.id)).toEqual(['r1']);
    expect(m.repos[0].worktrees.find((w) => w.worktree.path === A)!.sessions).toHaveLength(1);
  });
});
