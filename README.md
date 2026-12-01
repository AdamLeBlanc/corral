# Agent tmux Manager

A VS Code extension that manages coding-agent sessions (Claude Code, Codex, or your own) running in tmux, each in its own git worktree. Sessions survive closing VS Code. The extension shows what every agent is doing and tells you when one is waiting for you.

- **Sessions view**: tmux sessions, windows and panes, with agent status, pinning, adoption of hand-made sessions, and split/zoom/rename/kill controls.
- **Worktrees view**: every worktree of the open repositories, with a Changes list (diff against the merge-base with the base branch, or uncommitted only) and a Files list.
- **New agent session**: creates the worktree, copies/links files and runs your setup command, optionally picks GPUs, and starts the agent in an editor terminal attached to tmux.
- **Attention**: bell icon, view badge, status-bar item and notification when an agent needs you. `Ctrl+Alt+N` (`Cmd+Alt+N` on macOS) opens the longest-waiting session.
- **Cleanup and recovery**: killing a session can also remove its worktree and branch (with a check for uncommitted and unpushed work). After a reboot or `tmux kill-server`, sessions can be restored in the same worktrees with their previous conversation.

## Requirements

- tmux 3.2 or newer
- git
- Linux. The extension is a workspace extension (`extensionKind: workspace`), so with Remote - SSH, WSL or a dev container it runs on the **remote** side, and tmux, git and the agent CLIs must be installed there.
- The agent CLIs you want to use (`claude`, `codex`) on the remote `PATH`.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `agentTmux.tmuxPath` | `"tmux"` | Path to the tmux executable. |
| `agentTmux.pollIntervalMs` | `2000` (min 250) | How often tmux sessions and agent status are polled. |
| `agentTmux.stateDir` | `""` | State directory. Empty uses `$XDG_STATE_HOME/agent-tmux` (default `~/.local/state/agent-tmux`). |
| `agentTmux.worktreeRoot` | `""` | Parent directory for new worktrees. Empty places them next to the repository in `<repo>.worktrees`. |
| `agentTmux.tmuxDefaults` | see below | tmux option lines applied when the extension creates sessions. |
| `agentTmux.providers` | `[]` | Custom or overriding agent providers, merged by `id` over the built-in `claude` and `codex`. |
| `agentTmux.remoteControl` | `false` | Start remote control automatically: launch Claude with `--remote-control <session name>` so the session shows on your phone. When off, run `/remote-control` in a session to start it by hand. |
| `agentTmux.gpuPicker` | `true` | Offer GPU selection when launching sessions. |
| `agentTmux.attention.silenceSeconds` | `20` (min 0) | Seconds of unchanged output before an agent without hook data is considered idle. |
| `agentTmux.attention.notify` | `true` | Show a notification when an agent starts waiting on you. |
| `agentTmux.attention.includeUnrelated` | `false` | Count waiting sessions unrelated to this window in the badge and status bar. |
| `agentTmux.ctrlBPassthrough` | `true` | Send Ctrl+B to the terminal (the tmux prefix) instead of VS Code. |
| `agentTmux.worktreeSetup` | `{"copy": [], "link": [], "setup": ""}` | Per-repository worktree setup (resource scope). |

### Worktree setup

`agentTmux.worktreeSetup`, or a `.agent-tmux.json` at the repository root (which overrides the setting key by key), accepts:

```json
{
  "copy": [".env"],
  "link": ["node_modules"],
  "setup": "npm ci",
  "env": { "FOO": "bar" }
}
```

`copy` lists globs of files copied from the main worktree into a new worktree. `link` lists paths (files or directories, not globs) symlinked from the main worktree. `setup` is a shell command run in the new worktree. `env` is extra environment for the agent. Setup does not run when you start a session on an existing orphaned worktree.

## tmux options and your tmux.conf

The extension never edits `~/.tmux.conf`, and it does not pass `-f`, so your own config is loaded as normal. When it creates sessions it applies the lines of `agentTmux.tmuxDefaults`. The defaults are:

```
set -g mouse on
set -g history-limit 100000
set -g base-index 1
set -g renumber-windows on
set -sg escape-time 10
set -g default-terminal "tmux-256color"
set -g status-right '#S  %H:%M'
set -g set-clipboard on
set -s extended-keys on
set -as terminal-features ',xterm*:extkeys'
set -as terminal-features ',xterm*:RGB'
set -g focus-events on
setw -g aggressive-resize on
set -g pane-border-status top
set -g pane-border-format ' #P #{pane_current_command} '
setw -g monitor-bell on
```

Each line is sorted by scope:

- **Server-scoped options** are set once per tmux server, guarded by the global marker `@atm_server_init`, so later launches do not overwrite changes you made. With the defaults these are exactly: `escape-time`, `extended-keys`, `terminal-features` (two appended lines), `set-clipboard` and `focus-events`. Any line using `-s` is also treated as server-scoped, as are `terminal-overrides`, `buffer-limit`, `exit-empty` and `history-file`.
- **Session options** are set on each session the extension creates: `mouse`, `history-limit`, `base-index`, `renumber-windows`, `default-terminal`, `status-right`.
- **Window options** (`setw`, `set -w`, or known window options such as `aggressive-resize`, `pane-border-status`, `pane-border-format`, `monitor-bell`) are set on the agent window and installed as an `after-new-window` hook on the session, so windows you create later get them.

The extension also sets user options for its own bookkeeping (`@atm_managed`, `@atm_id`, `@atm_provider`, `@atm_worktree`, `@atm_repo`, `@atm_branch`, `@atm_base`, `@atm_view`, and `@atm_agent` on the agent pane) and `remain-on-exit on` for the agent pane, so an exited agent stays visible and can be restarted.

Edit `agentTmux.tmuxDefaults` to change or drop any of these.

## Hooks and status

Status comes from hooks injected **per launch**, so nothing is written to your global Claude or Codex configuration:

- **Claude**: `--settings '<json>'` adds `Notification`, `Stop` and `UserPromptSubmit` hooks that call the notifier with `needs-attention`, `idle` and `working`.
- **Codex**: `-c 'notify=[...]'` runs the notifier when a turn completes. If your `~/.codex/config.toml` has its own `notify` command, it is read and **preserved**: the notifier records the status and then runs your command with the original payload.

The notifier (`resources/notifier.sh`) is copied to `<stateDir>/bin/notifier.sh` with mode 755 and writes `<stateDir>/status/<id>.json` atomically. It reads `ATM_ID` and `ATM_STATE_DIR` from the session environment.

Without hook data (a provider with `hooks: {"type": "none"}`, or hooks that have not fired), status falls back to the `waitingPatterns` regexes matched against the agent pane and to output silence for `agentTmux.attention.silenceSeconds`.

A provider can also set `workingPatterns`, regexes for its on-screen busy line. When set, a match means working and no match means idle, with no silence timeout. Codex has one built in (`esc to interrupt`, from its `• Working (12s • esc to interrupt)` line). A Claude session launched by the extension is idle until its first hook, because its hooks report `working` on every prompt.

## State directory

```
<stateDir>/               # ~/.local/state/agent-tmux by default
  bin/notifier.sh         # installed copy of the hook notifier
  sessions/<id>.json      # registry: what is needed to restore a session
  status/<id>.json        # latest hook status of a session
  status/<id>.ack         # acknowledgement of a waiting episode
```

Status files of sessions that are neither live nor restorable are pruned at startup.

## Adding a provider

Add entries to `agentTmux.providers`. An entry with an existing `id` (`claude`, `codex`) overrides those fields. A new `id` needs at least `command`. The placeholders `${atmId}` and `${sessionName}` are substituted in the argument lists.

```json
"agentTmux.providers": [
  {
    "id": "aider",
    "label": "Aider",
    "command": "aider",
    "args": [],
    "newSessionArgs": [],
    "resumeArgs": ["--restore-chat-history"],
    "env": {},
    "hooks": { "type": "none" },
    "waitingPatterns": ["\\(Y\\)es/\\(N\\)o", "\\[Y/n\\]"]
  }
]
```

`hooks.type` is one of `claude-settings`, `codex-notify` or `none`. With `none`, attention relies on `waitingPatterns` and either `workingPatterns` (if set) or the silence timeout.

## Custom tmux prefix

Ctrl+B is forwarded to tmux automatically, but only while the tmux prefix is Ctrl+B. For another prefix, such as Ctrl+A, add a keybinding that sends its byte to the terminal:

```json
{
  "key": "ctrl+a",
  "command": "agentTmux.sendKeys",
  "args": { "text": "\u0001" },
  "when": "terminalFocus && agentTmux.tmuxTerminalFocused"
}
```

## Known limitations

- **Codex has no `--session-id`.** A resumed Codex session uses `resume --last`, so two Codex sessions on one worktree may resume the same conversation. Use one Codex session per worktree.
- **Fallback patterns track the CLIs' screen text.** The built-in `waitingPatterns` and `workingPatterns` were checked against claude 2.1.333 and codex-cli 0.172.0 (fixtures in `test/unit/fixtures/`). A CLI update that rewords its prompts can break them; recapture the fixtures and adjust (see "provider fallback patterns" in `docs/manual-test.md`).
- **Future work:** pasting images into a session, sending a file or selection to a session, and a markdown view of responses are not implemented.

## Development

```
npm install
npm run build
npm test                  # unit tests
npm run test:integration  # tmux integration tests (private tmux socket)
npm run package           # builds agent-tmux-manager-<version>.vsix
```

`docs/manual-test.md` is the manual test pass.
