import { parseDefaultLine, type ParsedOption } from '../tmux/defaults';
import type { LauncherDeps } from './sessionLauncher';
import type { Services } from './services';

/** Assembles the launcher's dependencies from the shared services and current settings. */
export async function launcherDeps(sv: Services): Promise<LauncherDeps> {
  const cgroupScript = await sv.cgroupScript;
  const settings = sv.settings();
  const defaults = settings.tmuxDefaults.map(parseDefaultLine).filter((o): o is ParsedOption => o !== null);
  return {
    tmux: sv.tmux, registry: sv.registry, stateDir: sv.stateDir, notifierPath: sv.notifierPath, cgroupScript,
    defaults, remoteControl: settings.remoteControl,
  };
}
