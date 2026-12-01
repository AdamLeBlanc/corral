export interface CorralTags {
  id: string;
  provider: string;
  worktree: string;
  repo: string;
  branch: string;
  base: string;
  /** Hook type injected at launch (a provider's hooks.type); absent for adopted or older sessions. */
  hooks?: string;
}

export interface TmuxSession {
  id: string;
  name: string;
  path: string;
  attached: number;
  activity: number;
  tags: CorralTags | null;
  isView: boolean;
}

export interface TmuxWindow {
  id: string;
  sessionId: string;
  index: number;
  name: string;
  active: boolean;
  bell: boolean;
  /** Last output in the window, epoch seconds. */
  activity: number;
}

export interface TmuxPane {
  id: string;
  windowId: string;
  sessionId: string;
  index: number;
  active: boolean;
  currentCommand: string;
  currentPath: string;
  dead: boolean;
  deadStatus: number | null;
  zoomed: boolean;
  isAgent: boolean;
}

export interface TmuxSnapshot {
  serverRunning: boolean;
  sessions: TmuxSession[];
  windows: TmuxWindow[];
  panes: TmuxPane[];
}
