import { countsAsWaiting } from './attention';
import type { TmuxPane } from '../tmux/types';
import type { AppModel, RegistryEntry, SessionView, WindowView } from './types';

export type SessionsNode =
  | { kind: 'session'; s: SessionView }
  | { kind: 'window'; s: SessionView; w: WindowView }
  | { kind: 'pane'; s: SessionView; w: WindowView; p: TmuxPane }
  | { kind: 'restorable'; entries: RegistryEntry[] }
  | { kind: 'restorableEntry'; e: RegistryEntry }
  | { kind: 'other'; sessions: SessionView[]; waiting: number }
  | { kind: 'empty'; message: string };

export function buildSessionsRoot(m: AppModel): SessionsNode[] {
  if (!m.tmuxAvailable) {
    return [{ kind: 'empty', message: 'tmux not found — install tmux or set agentTmux.tmuxPath' }];
  }
  if (!m.serverRunning && m.restorable.length === 0) {
    return [{ kind: 'empty', message: 'No tmux server running' }];
  }
  const root: SessionsNode[] = m.sessions.filter((s) => s.related).map((s) => ({ kind: 'session', s }));
  if (m.restorable.length > 0) root.push({ kind: 'restorable', entries: m.restorable });
  const others = m.sessions.filter((s) => !s.related);
  if (others.length > 0) {
    root.push({ kind: 'other', sessions: others, waiting: others.filter((s) => s.waiting).length });
  }
  return root;
}

export function sessionsChildren(n: SessionsNode): SessionsNode[] {
  switch (n.kind) {
    case 'session':
      return [...n.s.windows].sort((a, b) => a.index - b.index).map((w) => ({ kind: 'window', s: n.s, w }));
    case 'window':
      return n.w.panes.map((p) => ({ kind: 'pane', s: n.s, w: n.w, p }));
    case 'restorable':
      return n.entries.map((e) => ({ kind: 'restorableEntry', e }));
    case 'other':
      return n.sessions.map((s) => ({ kind: 'session', s }));
    default:
      return [];
  }
}

export function otherLabel(n: SessionsNode): string {
  if (n.kind !== 'other') return '';
  return `Other tmux sessions (${n.sessions.length})` + (n.waiting ? ` · ${n.waiting} waiting` : '');
}

export function pickNextWaiting(sessions: SessionView[], lastId: string | null, includeUnrelated = false): SessionView | null {
  const waiting = sessions
    .filter((s) => countsAsWaiting(s, includeUnrelated))
    .sort((a, b) => a.statusSince - b.statusSince);
  if (waiting.length === 0) return null;
  const i = lastId === null ? -1 : waiting.findIndex((s) => s.session.id === lastId);
  return waiting[(i + 1) % waiting.length];
}
