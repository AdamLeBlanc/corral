import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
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
      // tmux reports the resolved path, and /tmp is a link to /private/tmp on macOS.
      const cwd = realpathSync(tmpdir());
      await c.run(['new-session', '-d', '-s', 'a.b:c d', '-c', cwd]);
      expect(await c.isServerRunning()).toBe(true);
      // pane_current_path comes from the pane's process cwd, which can lag behind new-session on a
      // slow runner (CI saw the server's cwd instead), so poll until it settles rather than read once.
      const snap = await vi.waitFor(
        async () => {
          const s = await c.snapshot();
          expect(s.panes[0]?.currentPath).toBe(cwd);
          return s;
        },
        { timeout: 5000, interval: 50 },
      );
      expect(snap.serverRunning).toBe(true);
      expect(snap.sessions).toHaveLength(1);
      expect(snap.sessions[0].name).toBe('a_b_c d'); // tmux 3.2a rewrites '.' and ':' in session names to '_'
      expect(snap.sessions[0].tags).toBeNull();
      expect(snap.windows.length).toBeGreaterThanOrEqual(1);
      // window_activity is epoch seconds: within a minute of now.
      expect(Math.abs(snap.windows[0].activity - Date.now() / 1000)).toBeLessThan(60);
      expect(snap.panes.length).toBeGreaterThanOrEqual(1);
      expect(snap.panes[0].isAgent).toBe(false);
    }));

  it('reports the resolved path for a session started in a symlinked directory', () =>
    withTmux(async (c) => {
      const root = mkdtempSync(join(realpathSync(tmpdir()), 'corral-link-'));
      try {
        const target = join(root, 'target');
        const link = join(root, 'link');
        mkdirSync(target);
        symlinkSync(target, link);
        await c.run(['new-session', '-d', '-s', 'linked', '-c', link]);
        const snap = await vi.waitFor(
          async () => {
            const s = await c.snapshot();
            expect(s.panes[0]?.currentPath).toBe(target);
            return s;
          },
          { timeout: 5000, interval: 50 },
        );
        expect(snap.panes[0].currentPath).not.toBe(link);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }));

  it('rejects with TmuxNotFoundError when tmux is missing', async () => {
    await expect(new TmuxClient({ tmuxPath: '/nonexistent/tmux' }).snapshot()).rejects.toBeInstanceOf(
      TmuxNotFoundError,
    );
  });
});
