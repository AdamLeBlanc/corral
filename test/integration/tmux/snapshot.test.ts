import { describe, expect, it } from 'vitest';
import { TmuxClient, TmuxNotFoundError } from '../../../src/tmux/client';
import { withTmux } from '../../helpers/tmux';

describe('TmuxClient snapshot', () => {
  it('reports no server before any session exists', () =>
    withTmux(async (c) => {
      expect(await c.isServerRunning()).toBe(false);
      expect(await c.snapshot()).toEqual({ serverRunning: false, sessions: [], windows: [], panes: [] });
    }));

  it('lists a session with awkward name, its window and pane', () =>
    withTmux(async (c) => {
      await c.run(['new-session', '-d', '-s', 'a.b:c d', '-c', '/tmp']);
      expect(await c.isServerRunning()).toBe(true);
      const snap = await c.snapshot();
      expect(snap.serverRunning).toBe(true);
      expect(snap.sessions).toHaveLength(1);
      expect(snap.sessions[0].name).toBe('a_b_c d'); // tmux 3.2a rewrites '.' and ':' in session names to '_'
      expect(snap.sessions[0].tags).toBeNull();
      expect(snap.windows.length).toBeGreaterThanOrEqual(1);
      // window_activity is epoch seconds: within a minute of now.
      expect(Math.abs(snap.windows[0].activity - Date.now() / 1000)).toBeLessThan(60);
      expect(snap.panes.length).toBeGreaterThanOrEqual(1);
      expect(snap.panes[0].currentPath).toBe('/tmp');
      expect(snap.panes[0].isAgent).toBe(false);
    }));

  it('rejects with TmuxNotFoundError when tmux is missing', async () => {
    await expect(new TmuxClient({ tmuxPath: '/nonexistent/tmux' }).snapshot()).rejects.toBeInstanceOf(
      TmuxNotFoundError,
    );
  });
});
