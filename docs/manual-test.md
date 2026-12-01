# Manual tests

## Terminals and Ctrl+B passthrough

- Click a session in the Sessions view: an editor terminal attaches. Clicking again focuses the same terminal.
- Close the terminal: `tmux ls` is unchanged (the session is still running).
- In the session terminal, press Ctrl+B then `c`: a tmux window is created.
- In a plain (non-tmux) terminal, Ctrl+B toggles the sidebar.
- "Open Window in Own Terminal" (command palette is hidden; use a window node's command) shows a second window side by side. Closing it removes the `-view-` session from `tmux ls`.
- Run **Developer: Reload Window** with 2 session terminals open: no duplicate tabs, the sessions are still running, and Ctrl+B still reaches tmux.
