import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { TmuxClient } from '../../src/tmux/client';

/** Runs fn against a private tmux server (own socket, no config) and kills it afterwards. */
export async function withTmux(fn: (c: TmuxClient) => Promise<void>): Promise<void> {
  const c = new TmuxClient({
    socketName: `atm-test-${randomBytes(6).toString('hex')}`,
    configFile: '/dev/null',
  });
  let socketPath = '';
  try {
    await fn(c);
    socketPath = (await c.run(['display-message', '-p', '#{socket_path}']).catch(() => '')).trim();
  } finally {
    await c.run(['kill-server']).catch(() => undefined);
    // kill-server leaves the (now dead) socket file behind.
    if (socketPath) await rm(socketPath, { force: true });
  }
}
