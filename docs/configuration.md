# 🧭 Configuration

Every knob on the saddle. Settings live under `corral.*` in your VS Code settings.

- [Settings](#settings)
- [Worktree setup](#worktree-setup)
- [tmux options and your tmux.conf](#tmux-options-and-your-tmuxconf)
- [Custom tmux prefix](#custom-tmux-prefix)
- [Adding a provider](#adding-a-provider)
- [For job runner authors](#for-job-runner-authors)

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `corral.tmuxPath` | `"tmux"` | Path to the tmux executable. |
| `corral.pollIntervalMs` | `2000` (min 250) | How often tmux sessions and agent status are polled. |
| `corral.stateDir` | `""` | State directory. Empty uses `$XDG_STATE_HOME/corral` (default `~/.local/state/corral`). |
| `corral.worktreeRoot` | `""` | Parent directory for new worktrees. Empty places them next to the repository in `<repo>.worktrees`. |
| `corral.tmuxDefaults` | see [below](#tmux-options-and-your-tmuxconf) | tmux option lines applied when the extension creates sessions. |
| `corral.providers` | `[]` | Custom or overriding agent providers, merged by `id` over the built-in `claude` and `codex`. |
| `corral.remoteControl` | `false` | Start remote control automatically: launch Claude with `--remote-control <session name>` so the session shows on your phone. When off, run `/remote-control` in a session to start it by hand. |
| `corral.gpuPicker` | `true` | Offer GPU selection when launching sessions. |
| `corral.attention.silenceSeconds` | `20` (min 0) | Seconds of unchanged output before an agent without hook data is considered idle. |
| `corral.attention.notify` | `true` | Show a notification when an agent starts waiting on you. |
| `corral.attention.includeUnrelated` | `false` | Count waiting sessions unrelated to this window in the badge and status bar. |
| `corral.ctrlBPassthrough` | `true` | Send Ctrl+B to the terminal (the tmux prefix) instead of VS Code. |
| `corral.worktreeSetup` | `{"copy": [], "link": [], "setup": ""}` | Per-repository worktree setup (resource scope). |

## Worktree setup

Stock a new worktree before the agent rides in. Use `corral.worktreeSetup`, or a `.corral.json` at the repository root (which overrides the setting key by key):

```json
{
  "copy": [".env"],
  "link": ["node_modules"],
  "setup": "npm ci",
  "env": { "FOO": "bar" }
}
```

- `copy`: globs of files copied from the main worktree into a new worktree.
- `link`: paths (files or directories, not globs) symlinked from the main worktree.
- `setup`: a shell command run in the new worktree.
- `env`: extra environment for the agent.

Setup does not run when you start a session on an existing orphaned worktree.

## tmux options and your tmux.conf

Corral never edits `~/.tmux.conf`, and it does not pass `-f`, so your own config loads as normal. When it creates sessions it applies the lines of `corral.tmuxDefaults`. The defaults are:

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

- **Server-scoped options** are set once per tmux server, guarded by the global marker `@corral_server_init`, so later launches don't overwrite changes you made. With the defaults these are exactly: `escape-time`, `extended-keys`, `terminal-features` (two appended lines), `set-clipboard` and `focus-events`. Any line using `-s` is also treated as server-scoped, as are `terminal-overrides`, `buffer-limit`, `exit-empty`, `history-file`, `command-alias` and `user-keys`. The first launch claims the marker (value `pending:<time>`) before it sets anything, so two launches starting at the same moment don't both apply these, and sets it to `1` once every server option is in place. If a server option fails, the marker is cleared and the next launch tries again. If the run is cut off (VS Code reloads or crashes partway), a launch more than a minute later finds the `pending` marker and finishes the job. To apply the server defaults again, unset the marker (`tmux set -gu @corral_server_init`) or set it to anything other than `1`. For an appended line (`-a`) to `terminal-features`, `terminal-overrides`, `command-alias` or `user-keys`, the value is split on commas the way tmux splits it, and only the entries not already present (from your `~/.tmux.conf` or an earlier launch that stopped partway) are appended, so an entry is never added twice. Entries are compared exactly as written against what tmux reports, so an entry with escapes (such as `\E`) may not be recognized and can be appended again when a launch retries.
- **Session options** are set on each session Corral creates: `mouse`, `history-limit`, `base-index`, `renumber-windows`, `default-terminal`, `status-right`.
- **Window options** (`setw`, `set -w`, or known window options such as `aggressive-resize`, `pane-border-status`, `pane-border-format`, `monitor-bell`) are set on the agent window and installed as an `after-new-window` hook on the session, so windows you create later get them.

Corral also sets its own bookkeeping options (the `@corral_*` tags, see [how-it-works.md](how-it-works.md#the-tmux-tags)) and `remain-on-exit on` for the agent pane, so an exited agent stays visible and can be restarted.

Edit `corral.tmuxDefaults` to change or drop any of these.

## Custom tmux prefix

Ctrl+B is forwarded to tmux automatically, but only while the tmux prefix is Ctrl+B. For another prefix, such as Ctrl+A, add a keybinding (in `keybindings.json`) that sends its byte to the terminal:

```json
{
  "key": "ctrl+a",
  "command": "corral.sendKeys",
  "args": { "text": "\u0001" },
  "when": "terminalFocus && corral.tmuxTerminalFocused"
}
```

## Adding a provider

Any agent CLI can join the herd. Add entries to `corral.providers`:

- An entry with an existing `id` (`claude`, `codex`) overrides those fields.
- A new `id` needs at least `command`.
- The placeholders `${corralId}` and `${sessionName}` are substituted in the argument lists.

```json
"corral.providers": [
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

`hooks.type` is one of `claude-settings`, `codex-notify` or `none`. With `none`, attention relies on `waitingPatterns` and either `workingPatterns` (if set) or the silence timeout. See [how-it-works.md](how-it-works.md#hooks-and-status).

## For job runner authors

Writing a job runner that agents hand long jobs to? Here's what every Corral agent session carries in its environment:

| Variable | Meaning |
| --- | --- |
| `CORRAL_ID` | The session's id. |
| `CORRAL_STATE_DIR` | Corral's state directory. |
| `CORRAL_CGROUP_PARENT` | The session's delegated cgroup directory (`.../corral-<id>.scope`). Unset when delegation isn't available. |

- **Job cgroups:** create a sibling of `supervisor` under `$CORRAL_CGROUP_PARENT` (for example `$CORRAL_CGROUP_PARENT/job-1`), write the job's pid to its `cgroup.procs`, and read `memory.peak` and `memory.events` once the job and all its children have exited (`memory.peak` needs Linux 5.19 or later). Remove the directory with `rmdir` when done. Don't put processes directly in `$CORRAL_CGROUP_PARENT`: with `memory` enabled for children, only leaf cgroups can hold processes.
- **Messaging the agent:** read `$CORRAL_STATE_DIR/inbox/$CORRAL_ID.json` at send time, not at job start, and connect to its `socket` with its `token`. If the file is missing or the connection fails, fall back to the `CLAUDE_CODE_MESSAGING_SOCKET` and `CLAUDE_CODE_MESSAGING_TOKEN` captured when the job started. Codex sessions have no inbox file. See [how-it-works.md](how-it-works.md#sending-word-back).
- **Checking on a session's jobs:** `systemctl --user status corral-<id>.scope` lists every process in the scope. Corral never stops it; it ends when its last process exits.

More on the scope in [how-it-works.md](how-it-works.md#each-agent-gets-its-own-pen).
