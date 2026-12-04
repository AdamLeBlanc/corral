import type { TmuxClient } from '../tmux/client';
import type { Registry } from '../state/registry';
import type { StatusStore } from '../state/status';
import type { Settings } from '../settings';
import type { TerminalManager } from '../terminals/terminals';
import type { Refresher } from './refresher';

/** Shared objects created in activate(); later tasks register commands against this. */
export interface Services {
  tmux: TmuxClient;
  status: StatusStore;
  registry: Registry;
  refresher: Refresher;
  terminals: TerminalManager;
  stateDir: string;
  /** Installed copy of the notifier (<stateDir>/bin/notifier.sh), the path hooks must reference. */
  notifierPath: string;
  /**
   * Installed cgroup helper, once the activation probe shows delegation works; undefined when it doesn't.
   * Never rejects. Launches await it, so one started while the probe runs still gets a scope.
   */
  cgroupScript: Promise<string | undefined>;
  settings: () => Settings;
}
