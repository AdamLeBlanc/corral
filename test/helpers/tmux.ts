import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { TmuxClient } from '../../src/tmux/client';

/** Runs fn against a private tmux server (own socket, no config) and kills it afterwards. */
export async function withTmux(fn: (c: TmuxClient) => Promise<void>): Promise<void> {
  const c = new TmuxClient({
    socketName: `corral-test-${randomBytes(6).toString('hex')}`,
    configFile: '/dev/null',
  });
  let socketPath = '';
  try {
    // Resolved before fn so a throwing fn still gets its socket file removed.
    // start-server alone exits when no sessions exist, so ask the client for the path it would use.
    socketPath = (await c.run(['start-server', ';', 'display-message', '-p', '#{socket_path}']).catch(() => '')).trim();
    await fn(c);
  } finally {
    await c.run(['kill-server']).catch(() => undefined);
    // kill-server leaves the (now dead) socket file behind.
    if (socketPath) await rm(socketPath, { force: true });
  }
}
