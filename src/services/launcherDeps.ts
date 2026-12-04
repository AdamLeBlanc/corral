import { parseDefaultLine, type ParsedOption } from '../tmux/defaults';
import type { LauncherDeps } from './sessionLauncher';
import type { Services } from './services';

/** Assembles the launcher's dependencies from the shared services and current settings. */
export function launcherDeps(sv: Services): LauncherDeps {
  const settings = sv.settings();
  const defaults = settings.tmuxDefaults.map(parseDefaultLine).filter((o): o is ParsedOption => o !== null);
  return {
    tmux: sv.tmux, registry: sv.registry, stateDir: sv.stateDir, notifierPath: sv.notifierPath, cgroupScript: sv.cgroupScript,
    defaults, remoteControl: settings.remoteControl,
  };
}
