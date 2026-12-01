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
