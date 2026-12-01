# Changelog

## 0.0.1

Initial release.

- Sessions view: tmux sessions, windows and panes, with agent status and attention notifications.
- Worktrees view: worktrees with changes (diff against the merge-base) and files.
- New agent session flow: worktree creation, per-repo setup, GPU picker, Claude and Codex providers.
- Hook-based status (Claude `--settings`, Codex `-c notify`) with a prompt-pattern and output-silence fallback.
- Ctrl+B passthrough to tmux in session terminals.
- Session and worktree cleanup, and reboot recovery (restore sessions with their previous conversation).
