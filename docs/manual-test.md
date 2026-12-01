# Manual tests

## Terminals and Ctrl+B passthrough

- Click a session in the Sessions view: an editor terminal attaches. Clicking again focuses the same terminal.
- Close the terminal: `tmux ls` is unchanged (the session is still running).
- In the session terminal, press Ctrl+B then `c`: a tmux window is created.
- In a plain (non-tmux) terminal, Ctrl+B toggles the sidebar.
- "Open Window in Own Terminal" (window node context menu) shows a second window side by side. Closing it removes the `-view-` session from `tmux ls`.
- Run **Developer: Reload Window** with 2 session terminals open: no duplicate tabs, the sessions are still running, and Ctrl+B still reaches tmux.

## tmux controls, adopt, and pin

- Window node, right-click, Split Pane Horizontally / Vertically: a new pane appears in that window, cwd is the worktree (or the session path for unmanaged sessions).
- Pane node inline button splits horizontally. Session inline buttons: shell beside agent, open session.
- Session, right-click, New Window: a shell window opens in the worktree. "New Window in Own Terminal" opens it in a second editor terminal; closing that terminal removes the `-view-` session.
- Rename Session / Rename Window: input is prefilled; the tree and `tmux ls` show the new name. A pinned session stays pinned after renaming.
- Kill Window and Kill Pane show a modal confirmation. Kill Pane on the agent pane shows "Use Kill Session to stop the agent" and kills nothing.
- Select Pane / Toggle Pane Zoom: the pane is focused / zoomed in the attached terminal.
- Open Shell Beside Agent (managed session): a shell pane is split next to the agent in the worktree and the session terminal is shown or focused.
- Adopt: with an unmanaged tmux session (`tmux new -s manual`), right-click, Adopt Session as Managed, pick a provider and worktree. The session gains the managed menus, `tmux show -t manual @atm_managed` prints 1, and `<stateDir>/sessions/<id>.json` exists.
- Pin / Unpin: an unrelated session under "Other tmux sessions" moves into the main list after Pin, and back to "Other" after Unpin.
- From the command palette (no node), each command uses the focused tmux terminal's session, or asks which session/window/pane.

## New agent session

- Click the `+` in the Sessions view title and create a session on new branch `feat/demo`: the worktree is at `<repo>.worktrees/feat-demo`, the `.env` is copied, the agent starts in an editor terminal, and `tmux show -t <s> @atm_provider` is correct.
- Run `echo $CUDA_VISIBLE_DEVICES` in a "shell beside agent" pane: it matches the GPU pick (unset for "All GPUs", empty for "No GPU"). GPU items show `used by: <session>` for GPUs claimed by other sessions.
- Start from an orphaned worktree (listed first, described `orphaned`): no setup runs and no files are copied.
- Start a second agent on the same worktree: a modal warns, and "Launch anyway" proceeds.
- "Choose base…" asks for a base branch; plain "New worktree…" uses the current branch. Escape at any step creates nothing.
- Branch names that git rejects (`a..b`) or that already exist are refused in the input box.
