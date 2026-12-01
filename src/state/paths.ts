import * as path from 'node:path';

export function resolveStateDir(
  setting: string | undefined,
  env: Record<string, string | undefined> = process.env,
): string {
  if (setting) return setting;
  const base = env.XDG_STATE_HOME || path.join(env.HOME ?? '', '.local', 'state');
  return path.join(base, 'agent-tmux');
}

export const registryFile = (stateDir: string, id: string): string =>
  path.join(stateDir, 'sessions', `${id}.json`);
export const statusFile = (stateDir: string, id: string): string =>
  path.join(stateDir, 'status', `${id}.json`);
export const ackFile = (stateDir: string, id: string): string =>
  path.join(stateDir, 'status', `${id}.ack`);
