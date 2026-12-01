import type { Worktree } from '../git/worktrees';
import type { TmuxPane, TmuxSession, TmuxWindow } from '../tmux/types';

export type AgentStatus = 'working' | 'needs-attention' | 'idle' | 'exited' | 'unknown';

export interface StatusRecord {
  status: 'working' | 'needs-attention' | 'idle';
  provider: string;
  ts: number;
  source: 'hook';
}

export interface RegistryEntry {
  id: string;
  sessionName: string;
  provider: string;
  worktree: string;
  repo: string;
  branch: string;
  base: string;
  env: Record<string, string>;
  createdAt: number;
}

export interface WindowView extends TmuxWindow {
  panes: TmuxPane[];
}

export interface SessionView {
  session: TmuxSession;
  windows: WindowView[];
  managed: boolean;
  related: boolean;
  pinned: boolean;
  status: AgentStatus;
  statusSince: number;
  waiting: boolean;
  agentPaneId: string | null;
  /** GPU setting from the registry entry ("GPU 0", "CPU only"); undefined when unset or unknown. */
  gpu?: string;
}

export type WorktreeState = 'main' | 'active' | 'restorable' | 'orphaned';

export interface WorktreeView {
  repo: string;
  worktree: Worktree;
  state: WorktreeState;
  sessions: SessionView[];
  registry: RegistryEntry[];
  base: string;
}

export interface RepoView {
  root: string;
  worktrees: WorktreeView[];
}

export interface AppModel {
  tmuxAvailable: boolean;
  serverRunning: boolean;
  sessions: SessionView[];
  restorable: RegistryEntry[];
  repos: RepoView[];
  waitingCount: number;
  otherWaitingCount: number;
}
