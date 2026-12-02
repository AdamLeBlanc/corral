import { describe, expect, it, vi } from "vitest";
import { TmuxClient, TmuxNotFoundError } from "../../../src/tmux/client";
import { withTmux } from "../../helpers/tmux";

describe("TmuxClient snapshot", () => {
  it("reports no server before any session exists", () =>
    withTmux(async (c) => {
      expect(await c.isServerRunning()).toBe(false);
      expect(await c.snapshot()).toEqual({
        serverRunning: false,
        sessions: [],
        windows: [],
        panes: [],
      });
    }));

  it("lists a session with awkward name, its window and pane", () =>
    withTmux(async (c) => {
      await c.run(["new-session", "-d", "-s", "a.b:c d", "-c", "/tmp"]);
      expect(await c.isServerRunning()).toBe(true);
      // pane_current_path comes from the pane's process cwd, which can lag behind new-session on a
      // slow runner (CI saw the server's cwd instead), so poll until it settles rather than read once.
      const snap = await vi.waitFor(
        async () => {
          const s = await c.snapshot();
          expect(s.panes[0]?.currentPath).toBe("/tmp");
          return s;
        },
        { timeout: 5000, interval: 50 },
      );
      expect(snap.serverRunning).toBe(true);
      expect(snap.sessions).toHaveLength(1);
      expect(snap.sessions[0].name).toBe("a_b_c d"); // tmux 3.2a rewrites '.' and ':' in session names to '_'
      expect(snap.sessions[0].tags).toBeNull();
      expect(snap.windows.length).toBeGreaterThanOrEqual(1);
      // window_activity is epoch seconds: within a minute of now.
      expect(
        Math.abs(snap.windows[0].activity - Date.now() / 1000),
      ).toBeLessThan(60);
      expect(snap.panes.length).toBeGreaterThanOrEqual(1);
      expect(snap.panes[0].isAgent).toBe(false);
    }));

  it("rejects with TmuxNotFoundError when tmux is missing", async () => {
    await expect(
      new TmuxClient({ tmuxPath: "/nonexistent/tmux" }).snapshot(),
    ).rejects.toBeInstanceOf(TmuxNotFoundError);
  });

  // Regression for #5: under LANG=C, tmux 3.6a prints the field separator as '_' unless
  // the client passes -u. Verified by removing -u from TmuxClient: this test fails.
  it("parses a snapshot under LANG=C", async () => {
    const prev = {
      LANG: process.env.LANG,
      LC_ALL: process.env.LC_ALL,
      LC_CTYPE: process.env.LC_CTYPE,
    };
    process.env.LANG = "C";
    process.env.LC_ALL = "C";
    delete process.env.LC_CTYPE;
    try {
      await withTmux(async (c) => {
        await c.run(["new-session", "-d", "-s", "lang-c", "-c", "/tmp"]);
        const snap = await vi.waitFor(
          async () => {
            const s = await c.snapshot();
            expect(s.sessions).toHaveLength(1);
            expect(s.sessions[0].name).toBe("lang-c");
            expect(s.panes[0]?.currentPath).toBe("/tmp");
            return s;
          },
          { timeout: 5000, interval: 50 },
        );
        expect(snap.windows.length).toBeGreaterThanOrEqual(1);
        expect(snap.panes.length).toBeGreaterThanOrEqual(1);
      });
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
