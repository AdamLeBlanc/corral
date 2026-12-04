# Changelog

## 0.1.0 (unreleased)

The first public release, now called **Corral**. Round up your coding agents.

- Renamed to Corral: settings and commands are `corral.*`, the repo config file is `.corral.json`, tmux tags are `@corral_*`, the session environment uses `CORRAL_ID` and `CORRAL_STATE_DIR`, and the state directory is `$XDG_STATE_HOME/corral` (default `~/.local/state/corral`).
- New logo and icons: a cowboy hat on a terminal prompt.
- New agent session flow: remote branches without a local copy are offered, fetched when the picker opens.
- Will be published to the VS Code Marketplace and Open VSX, with a `.vsix` on GitHub Releases. Odd minor versions (like 0.1.x) are pre-releases.
- Removing a worktree with its branch no longer fails on unmerged branches, and a failed removal no longer leaves an orphaned session.
- Works with tmux 3.4 (Ubuntu 24.04): new sessions are found, restored and killed instead of failing with "could not be found in tmux". Paths with non-ASCII characters also survive a remote with no UTF-8 locale.
- Each agent session runs in its own delegated systemd scope, `corral-<id>.scope`, with `CORRAL_CGROUP_PARENT` exported so a job runner can measure each job's memory, and Claude sessions keep `<stateDir>/inbox/<id>.json` naming their live messaging socket. Hosts without systemd start agents as before.

Everything from 0.0.1, the first private build:

- Sessions view: tmux sessions, windows and panes, with agent status and attention notifications.
- Worktrees view: worktrees with changes (diff against the merge-base) and files.
- New agent session flow: worktree creation, per-repo setup, GPU picker, Claude and Codex providers.
- Hook-based status (Claude `--settings`, Codex `-c notify`) with a prompt-pattern and output-silence fallback.
- Ctrl+B passthrough to tmux in session terminals.
- Session and worktree cleanup, and reboot recovery (restore sessions with their previous conversation).
