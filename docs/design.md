# Corral: VS Code extension design

Date: 2026-12-01
Status: approved 2026-12-01

> The original design spec, written before the extension was named Corral. Names are updated to the current ones, the motivation is written generically, and a few stale details (such as the remote-control default) are corrected; the design itself is kept as written. For how things work today, see [how-it-works.md](how-it-works.md) and [configuration.md](configuration.md).

## Intent and why

Corral is for developers who run several coding agents in parallel on a remote Linux box. Capability isn't the blocker; ergonomics are.

- A typical setup: VS Code on a local machine, attached to a remote Linux host (over Remote - SSH, WSL or a dev container) that keeps running while the local machine connects and disconnects.
- The agents are subscription CLIs, mainly Claude Code (`claude`) and OpenAI Codex (`codex`). The models are in the cloud. The CLI processes run on the remote host, in git worktrees.
- Away from the desk, people check on agents from a phone through the vendors' own remote-connect features, not SSH. Those features only work while the CLI process is still alive on the remote host.
- The vendor VS Code extensions look nice but are rigid, and they're tied to the VS Code window. Running the CLIs in tmux is flexible and durable, but managing tmux by hand is tedious. A GUI for switching sessions, seeing diffs, and driving tmux removes that tedium.

It's meant as an open-source extension: useful to anyone with this kind of setup, and eventually published to the VS Code Marketplace and Open VSX.

## Goals

1. **A visual session manager.** A sidebar lists every agent session: name, provider, worktree/branch, and status (working / needs attention / idle / exited). One click opens a session.
2. **Durable sessions.** Every agent runs in a tmux session on the remote host. It survives dropped connections, local machine sleep, and VS Code server restarts. You can always attach by hand (`tmux attach -t …`), and vendor remote-connect keeps working.
3. **Worktrees, files, and diffs.** A Worktrees view shows every worktree (active, restorable, or orphaned). For each one you can browse its files, see its changes in VS Code's native diff editor in one or two clicks, and launch a new session against it.
4. **Attention.** When an agent stops or needs input, the session is highlighted in the sidebar, with a badge count on the view and a non-modal VS Code notification.
5. **Full tmux controls in the GUI.** Split pane (horizontal/vertical), new window, kill window or pane, rename session or window, switch session/window/pane, kill session. The main use case: open a shell next to a running agent (split, or a new window) to run commands without disturbing the agent.
6. **Multiple providers.** Claude and Codex are built in. Other CLIs can be added through a declarative provider definition in settings, with no code changes.
7. **Convenience tmux defaults** applied to sessions the extension creates (see below).
8. **Per-session environment, GPU-aware.** Each session can carry env vars, most importantly `CUDA_VISIBLE_DEVICES`, so parallel agents running training or inference don't fight over a GPU.
9. **Worktree setup.** New worktrees get the untracked files they need (copy `.env`-style files, symlink large datasets/model weights), and an optional per-repo setup command runs.
10. **Reboot recovery.** After the remote host reboots (and the tmux server is gone), the extension offers to restore sessions, relaunching each agent with its resume command in the same worktree.
11. **Jump to next waiting session.** A keybinding and a status-bar item showing the needs-attention count.
12. **Ctrl+B passes through to tmux.** While a tmux terminal has focus, the tmux prefix reaches tmux instead of toggling VS Code's sidebar.

### Nice-to-haves (after the core)

These recover extras the vendor GUIs offer. None of them is a deal-breaker.

- **Paste image into session.** Save the clipboard image to a file in the session's worktree on the remote host, then type its path into the agent's prompt. Feasibility note: a workspace-side extension can't read clipboard images (`vscode.env.clipboard` is text-only). The likely route is a small webview "paste target", since webviews run on the local (UI) side and receive image paste events, and can post the bytes to the extension. A companion UI-side extension is the fallback. The builder confirms which works.
- **Send file or selection to session.** From the editor or explorer context menu, type `@path` or `path:L1-L2` into a chosen session.
- **Markdown view of responses.** Render an agent's latest response or plan from its on-disk transcript (Claude: `~/.claude/projects/…`, Codex: `~/.codex/sessions/…`) in VS Code's markdown preview. This is an optional per-provider capability.
- **Canvas-like document.** Only partially covered by the markdown view. Not planned beyond that.

## Non-goals

- Running local models, or calling LLM APIs directly. The extension launches CLIs and never talks to model providers.
- A phone or web UI. Vendor apps cover remote monitoring.
- Recreating the vendor extensions' chat UI.
- A background service on the remote host (see Approaches).
- Windows-native support. The target is a Linux remote (including WSL), where tmux exists.

## Anti-goals (failure even if it "works")

- Agents die or lose state when VS Code disconnects or reloads.
- It silently rewrites the user's global config (`~/.tmux.conf`, `~/.claude/settings.json`, `~/.codex/config.toml`).
- Sessions become opaque, so you can't drive them with plain tmux.
- It's as tedious as raw tmux: too many prompts or clicks for common actions.
- Adding a new provider requires a code change.

## Constraints

- It must run on the remote side (`extensionKind: ["workspace"]`), because tmux, worktrees, and the agent CLIs all live on the remote host.
- Remote environment: Linux/WSL, tmux ≥ 3.2.
- Subscription CLIs with interactive TUIs. They read Esc (to interrupt) and need a 256-color terminal.
- Verified CLI hooks for per-launch configuration, which avoids global config edits:
  - `claude --settings <file-or-json>` loads additional settings (hooks) for that launch. `claude --remote-control [name]` starts a session with Remote Control enabled.
  - `codex -c key=value` overrides config for that launch (for example `notify=[...]`).

## Approaches considered

**A. The extension talks directly to tmux (chosen).** The extension calls the `tmux` CLI to list, create, control, and attach. tmux itself is the source of truth for which sessions exist, with metadata stored as tmux user options. Status comes from small status files written by provider hooks, with a terminal-content fallback. Nothing to install except tmux. Status only updates while a VS Code window is open, and multiple windows each derive the same state from tmux.

**B. Extension plus a background service on the remote host.** A daemon owns sessions, worktrees, and status, and the extension is a client. It tracks status with VS Code closed and could feed other front ends, but it's a second program to install, run, and keep version-matched. That's real friction for Marketplace users, and the phone case is already covered by the vendor apps. Rejected for now. The status-file layout should be designed so B could be added later without a rewrite.

**Ruled out:** VS Code's built-in persistent terminals, which die on server restart and can't be reached from outside VS Code. dtach/abduco/zellij, because tmux is widely known and easy to attach to by hand.

A was chosen.

## Design

### Session model

- A **managed session** is a tmux session created by the extension. It's tagged with tmux user options, so tmux is the live source of truth and plain tmux can see everything:
  - `@corral_managed 1`, `@corral_id <stable uuid>`, `@corral_provider <id>`, `@corral_worktree <abs path>`, `@corral_repo <abs path of main repo>`, `@corral_branch <name>`, `@corral_base <base ref>`.
- **Session registry (for reboot recovery).** Because tmux holds nothing after a reboot, the extension also keeps `$STATE_DIR/sessions/<corral_id>.json` with the same fields, plus session name, env, and the provider's launch args. This is a durable record, not live state: whenever tmux is running, tmux wins and the registry is updated to match.
  - On startup, the extension compares the registry with live tmux sessions. Entries with no live session (and an existing worktree, in a repo open in this window) are shown in a "Restorable" group with "Restore" and "Restore all" actions, and a one-time notification when any are found.
  - Restore recreates the tmux session with the same name, tags, env, and defaults, then launches the provider's `resumeArgs` (for example `claude --continue`, `codex resume --last`) in the worktree. If resume fails, the agent starts fresh.
  - A registry entry is removed when the user kills the session through the extension, or dismisses it from "Restorable".
  - Files are keyed by `@corral_id`, not the tmux session name, so renames don't break the link. Status files use the same key.
- Window 1, pane 1 of a managed session runs the agent. Other windows and panes are free for shells and anything else.
- Non-managed tmux sessions are also listed, so the GUI works as a general tmux manager. Agent features (diffs, status) are unavailable for them unless the user "adopts" one by setting its provider and worktree.
- **Project-related vs. unrelated sessions.** The Sessions view separates sessions that belong to the current project from everything else. Unrelated ones are tucked away but still reachable. A session is **related** if any of these hold:
  - it's managed and its `@corral_repo` is a repo open in this window;
  - its start directory (`#{session_path}`) is inside an open repo or one of that repo's worktrees;
  - any pane's current directory (`#{pane_current_path}`) is inside an open repo or one of its worktrees.
- **Layout:** related sessions are listed at the top level, managed ones first. Everything else goes in one **"Other tmux sessions (N)"** group at the bottom. It's collapsed by default and remembers its expanded/collapsed state. Inside it, every tmux control works the same. The user can pin an unrelated session to promote it to the related list for this workspace (stored in workspace state), or unpin it.
- **Attention for unrelated sessions:** if a managed agent session in "Other" needs attention, the collapsed group's label shows it (`Other tmux sessions (5) · 1 waiting`). It doesn't raise a pop-up notification or count toward the view badge or status-bar count, which stay focused on this project. A setting can include them if the user prefers.

### Creating a session ("New agent session")

A quick-pick flow with as few steps as possible:
1. Provider (remembers the last one used).
2. Repo: the current workspace's git repo by default.
3. Worktree: new (enter a branch name, base defaults to the current branch), existing worktree/branch, remote-only branch, or an open pull request. Pull requests come from `gh pr list` and only appear when `gh` is installed and signed in. A PR is checked out with `gh pr checkout <n>` (plus `--branch <name>` when the local name isn't the head branch's) inside a new worktree that starts detached at the PR's target branch, which is also the base. Corral adds nothing to git's config beyond what `gh` sets: a same-repo PR gets its real branch tracking the remote, and a fork PR gets its head branch fetched from `refs/pull/<n>/head`, with pull (and push, when maintainers may edit) pointed at the fork. Corral knows which local branch belongs to which PR from the branch's upstream config (`branch.<b>.remote` and `branch.<b>.merge`), never from a fork's branch name alone, since forks often share one (`patch-1`). A same-repo PR also claims a branch of its head's name whose upstream isn't some other repo, so the author's branch pushed without `-u` still counts. The local name is the branch the PR already owns, else the head branch's name (`<owner>/<head>` when it would shadow the default branch, as `gh` does), else `<owner>/<head>`, else `pr-<n>`: the first that no local branch has, so one fork's `patch-1` never lands on another's. If `gh` fails, the worktree is removed, along with the PR's branch if `gh` had just created it. A same-repo PR's branch is not listed again as a remote branch. A fork PR's branch has no local tracking ref, so cleanup reads the PR head with `git ls-remote` (no fetch, nothing written) and counts the commits it lacks. When that fails, or the head commit isn't local, it counts against the base and warns that commits made here will be lost.
4. No session-name prompt. The name is the last segment of the branch (`feat/demo` becomes `demo`, and a PR's session is named after its branch the same way), with the repo name in front for the default branch and detached worktrees (`corral-main`). Clashes get `-2`, `-3`. "Rename Session" changes it later.
5. GPU: a quick-pick of the remote host's GPUs, from `nvidia-smi --query-gpu=index,name,memory.used --format=csv`, with "all" and "none" options. It sets `CUDA_VISIBLE_DEVICES`. The step is skipped when there are no NVIDIA GPUs or the user turns it off. Each GPU shows which other sessions already use it.

The extension then:
- Creates the worktree (`git worktree add`) under a configurable root. The default is a sibling directory, `<repo>/../<repo>.worktrees/<branch>`, so worktrees stay out of the main repo's search and indexing.
- Runs worktree setup (new worktrees only), configured per repo in `.vscode/settings.json` or a repo-level `.corral.json`:
  - `copy`: glob list of untracked files copied from the main worktree (for example `.env*`).
  - `link`: paths symlinked from the main worktree (for example `data/`, `weights/`), so big assets aren't duplicated.
  - `setup`: a shell command run in the worktree. It runs in a second tmux window named `setup`, so it's visible and doesn't block the agent from starting.
- Sets session env: `CUDA_VISIBLE_DEVICES` from step 5, plus any `env` map from the provider definition or repo config. It uses `new-session -e` so every pane in the session inherits it.
- Creates the tmux session with `cwd` = worktree, applies the defaults, sets the `@corral_*` tags, and launches the provider command in pane 1.
- Opens it in a VS Code terminal.

### tmux defaults

Core settings:

```
set -g mouse on                 # scroll and select with the mouse
set -g history-limit 100000     # agents print a lot
set -g base-index 1
set -g renumber-windows on
set -sg escape-time 10          # snappy Esc, which agents use to interrupt
set -g default-terminal "tmux-256color"
set -g status-right '#S  %H:%M'  # current session name in the status bar
```

Additional defaults:

```
set -g set-clipboard on                          # tmux copy → local clipboard via OSC 52
set -s extended-keys on                          # Shift+Enter etc. reach the agent CLIs
set -as terminal-features ',xterm*:extkeys'
set -as terminal-features ',xterm*:RGB'          # truecolor
set -g focus-events on
setw -g aggressive-resize on                     # one session viewed in two places
set -g pane-border-status top
set -g pane-border-format ' #P #{pane_current_command} '
setw -g monitor-bell on                          # agents ring the bell when they want you
```

Plus `remain-on-exit on` on the **agent pane only** (`set-option -p`), so a crashed agent's last output stays visible and "exited" is detectable (`#{pane_dead}`).

Server-scoped ones (`escape-time`, `extended-keys`, `terminal-features`, `set-clipboard`, `focus-events`) affect the user's other tmux sessions. All are harmless or beneficial, but they're applied only once per server start, and the docs list them.

How they're applied is chosen to avoid the "silently rewrites global config" anti-goal: the extension never edits `~/.tmux.conf`, and it uses the user's normal tmux server (default socket), so plain `tmux attach` works.
- Session-scoped options (mouse, history-limit, base-index, renumber-windows, default-terminal, status-right) are set per managed session with `set-option -t <session>`. `history-limit` must be in effect before panes are created, so it's set at session creation (for example via `new-session` followed immediately by setting it, then creating the agent window, or by passing it at server start). The builder decides the exact sequencing.
- `escape-time` is server-wide. It's set when the extension first starts a server or creates a session. 10 ms is harmless to other sessions.
- The defaults are exposed as a setting (a list of tmux option commands) that the user can edit or clear.

### Opening and viewing sessions in VS Code

- "Open" creates a VS Code terminal in the editor area named after the session, running `tmux attach -t <session>`. If one is already open for that session, it's focused instead of duplicated.
- **Open a window in its own VS Code terminal:** to view a different tmux window of the same session alongside, the extension uses a grouped session (`tmux new-session -t <session> -s <session>-view-N`) attached in a new VS Code terminal. Grouped sessions share windows but can show a different current window. View sessions are cleaned up when their terminal closes and are hidden from the sidebar.
- Closing a VS Code terminal only detaches. It never kills the tmux session.
- **Ctrl+B passthrough.** VS Code normally catches Ctrl+B (toggle sidebar) before the terminal sees it. The extension contributes a keybinding scoped to its tmux terminals that sends the prefix to the terminal (`workbench.action.terminal.sendSequence` with `\u0002`). The `when` clause uses a context key the extension sets while one of its terminals is focused, and it follows the user's actual tmux prefix if they changed it (read via `tmux show -gv prefix`). It's on by default and can be turned off with a setting. Ctrl+B in non-tmux terminals is untouched.

### tmux controls

These are available from the sidebar's context menus, inline buttons, and the command palette. They act on the selected session/window/pane in the tree, or on the session attached to the focused terminal.
- Session: new, rename, kill (with confirmation, plus an offer to remove the worktree), switch to it (opens or focuses its terminal).
- Window: new (shell in the worktree dir), rename, kill, select. Optionally "new window → open in its own VS Code terminal".
- Pane: split horizontal or vertical (shell in the worktree dir), kill, select, zoom toggle.
- "Shell beside agent" is a one-click shortcut: split the agent's window and start a shell in the worktree directory.
- The tree shows sessions → windows → panes, with names and each pane's running command (`#{pane_current_command}`).

### Attention and status

Status per managed session: **working**, **needs-attention**, **idle/done**, **exited** (agent process gone or session ended).

- **Hook-based (preferred).** At launch, the extension passes per-launch config so the CLI runs a small notifier when it stops or needs input. The notifier writes `$STATE_DIR/<session>.json` (`{status, provider, ts, message?}`), where `STATE_DIR` defaults to `${XDG_STATE_HOME:-~/.local/state}/corral/`.
  - Claude: `--settings` JSON with `Notification` → needs-attention, `Stop` → idle, and `UserPromptSubmit` → working.
  - Codex: `-c notify=[...]` pointing at the notifier. Codex's notify fires on turn completion, so it maps to idle/needs-attention. Working is inferred when output resumes, or by the fallback. Codex's `notify` is a single command, so a per-launch override would replace any notifier the user already set. To honor the "don't clobber user config" anti-goal, the extension reads the user's existing `notify` from `~/.codex/config.toml` and passes it to our notifier, which runs it after writing status.
  - The notifier ships with the extension (a small shell or Node script) and is invoked by absolute path.
- **Fallback (providers without hooks, adopted sessions, and as a safety net).** Periodic `capture-pane` of the agent pane, matched against provider-defined "waiting" regexes, plus a silence timeout via tmux `monitor-silence` / activity flags, plus the bell flag (`#{window_bell_flag}`). Adopted sessions only get the fallback, because hooks can't be added to an already-running agent.
- The extension watches `STATE_DIR` (file watcher) and also polls tmux on an interval (a few seconds) for session, window, and pane changes. Using `tmux -C` control mode for push events is a possible upgrade, left to the builder.
- **Surfacing:** the needs-attention sessions sort to the top with a distinct icon/color, there's a badge count on the view container, a status-bar item (`$(bell) 2`, which jumps to the next waiting session when clicked), and a VS Code notification fires on transition into needs-attention, with an "Open" action. Opening or focusing the session clears the attention state. The clear is written to the status file, so other VS Code windows see it too.
- **"Next waiting session"** command, with a default keybinding the builder picks, cycles through needs-attention sessions oldest-first and opens each.

### Worktrees view

The sidebar container has two views: **Sessions** (sessions → windows → panes, for tmux control) and **Worktrees** (the git side). Worktrees are first-class, not just a property of a session.

- **Which worktrees are shown:** every worktree from `git worktree list --porcelain` for each repo **open in the current VS Code window** (the git repos of its workspace folders), and nothing else. Other repos would be clutter. Worktrees are grouped by repo. The main worktree is shown but marked as such.
- **Same scope for restore:** "Restorable" entries (and the startup restore notification) only cover repos open in this window. Registry entries for other repos are kept, and appear when that repo is opened. The Sessions view still lists every live tmux session, with unrelated ones grouped under "Other tmux sessions" (see Session model).
- **Each worktree node shows** the branch, the sessions attached to it (zero or more, each with its status icon), changed-file count, ahead/behind versus its base, and a state:
  - **Active**: one or more live sessions.
  - **Restorable**: no live session, but there's a registry entry (after a reboot, for example). The node offers "Restore".
  - **Orphaned**: no live session and no registry entry, for example after you killed the session and kept the worktree, or created a worktree by hand. It stays visible, dimmed, with its own "Orphaned" filter/sort group so it isn't forgotten.
- **Children of a worktree node:**
  - **Changes**: the diff list (see Diffs).
  - **Files**: a browsable file tree of the worktree, read from disk. Clicking opens the file in a normal editor tab, so you can read *and* edit it. It shows everything on disk except `.git`, loading each folder when expanded; gitignored entries are dimmed.
  - **Sessions**: the attached sessions. Clicking opens or focuses each one.
- **Actions on a worktree:** "New session here" (pick provider/GPU; skips worktree creation and setup), Open in new VS Code window, Add to workspace, Reveal in OS file manager, Copy path, Remove worktree (see Cleanup).
- **Several sessions on one worktree** are allowed. For example, a Claude and a Codex session reviewing the same branch. The extension warns once when you launch a second agent on a worktree that already has one, because two agents editing the same files can collide.
- The "New agent session" flow's worktree step lists existing worktrees too, orphaned ones first, so they're easy to pick back up.
- In the Sessions view, each managed session links to its worktree, and has a "Changes" shortcut that shows the same data as the worktree's Changes node.

### Diffs

- Each worktree (and each managed session, via its worktree) has a "Changes" list of files changed in that worktree, compared to the merge-base with its base ref, including uncommitted and untracked changes. That's because "what has this agent done on its branch" is the useful question. A toggle shows uncommitted-only. For managed sessions the base is `@corral_base`. For orphaned or hand-made worktrees it's the default-branch rule in Cleanup.
- Clicking a file opens `vscode.diff` (base version ↔ working-tree file). Base versions are read via `git show <ref>:<path>` through a read-only content provider, or the built-in git extension's `git:` URIs if they work for worktrees outside the open workspace. The builder decides which.
- There's an "Open worktree in new window" action and an "Add worktree to workspace" action for people who want the full SCM view.
- The changes list refreshes on the status poll and on file-watch events in the worktree, debounced.

### Providers

A provider definition (built-ins plus user-defined ones in `settings.json`) looks like this:

```jsonc
{
  "id": "claude",
  "label": "Claude Code",
  "command": "claude",
  "args": [],                            // user-editable default args
  "remoteControlArgs": ["--remote-control", "${sessionName}"], // added only when remote control is on
  "resumeArgs": ["--continue"],          // used by Restore; Codex: ["resume", "--last"]
  "env": {},                              // extra env for this provider's sessions
  "hooks": { "type": "claude-settings" }, // or "codex-notify", or "none"
  "waitingPatterns": ["…regex…"],        // fallback detection
  "transcript": { "type": "claude" }      // optional, for the markdown view
}
```

- `hooks.type` selects one of a small set of built-in hook adapters. A user-defined provider with `"none"` falls back to pattern and silence detection. That's the "add later without code" path. New hook adapters are a code change, and that's acceptable.
- Whether Claude starts with `--remote-control` is a setting (`corral.remoteControl`). It defaults to **off**; turn it on to follow sessions from a phone, or run `/remote-control` inside a session.

### Cleanup

- **Closing (killing) a managed session always asks what to do with its worktree**, with three choices:
  - **Keep worktree** (the default, and the result of dismissing the dialog). The worktree becomes orphaned and stays visible.
  - **Remove worktree** (keeps the branch).
  - **Remove worktree and delete branch.**
  - The prompt warns about uncommitted changes and unpushed commits.
  - If other live sessions still use the worktree, the prompt isn't shown, and the worktree is kept.
  - The main worktree is never offered for removal.
- "Remove worktree" on an orphaned worktree, from the Worktrees view, uses the same dialog and warnings. Nothing is ever deleted without confirmation.
- Status files for sessions that are neither live nor in the registry are pruned. Registry entries are kept until killed or dismissed (see Session registry).
- For existing branches, the diff base defaults to the repo's default branch (`origin/HEAD`, falling back to `main`/`master`), and it's editable per session.

### Tech choices

- TypeScript VS Code extension, using standard `yo code`-style scaffolding, esbuild bundling, and vitest for unit tests of the pure logic (tmux output parsing, provider config, status mapping). There's an integration test layer against a real tmux server on a private socket (`tmux -L corral-test`) so tests never touch the user's sessions.
- All tmux calls go through one small wrapper module (exec + `-F` format parsing), so a control-mode upgrade later is contained.

## Left to the builder

- Exact tmux command sequencing at session creation (especially applying `history-limit` before panes exist).
- Polling vs. `tmux -C` control mode.
- How base-version file contents are served for diffs.
- Icons, colors, exact menu layout, and keybinding suggestions.
- The exact fallback waiting regexes for Claude and Codex.
- Notifier implementation language (POSIX sh vs. Node).
- Exact `resumeArgs` for each built-in provider, verified against the installed CLI versions.
- Order of work, as long as the core (sessions + registry + tmux controls + open/attach, then attention, then diffs, then GPU/env, worktree setup, and restore) comes before the nice-to-haves.

## Decisions confirmed during planning (2026-12-01)

- "Waiting on you" covers both `needs-attention` and `idle` (finished, your turn). Both count toward the badge, the status bar, notifications, and next-waiting, with different icons.
- Ctrl+B passthrough is a static `ctrl+b` keybinding, active only while the tmux prefix is `C-b`. Users with another prefix add their own keybinding to `corral.sendKeys`, as documented in docs/configuration.md.
- Claude sessions launch with `--session-id <corral_id>` and resume with `--resume <corral_id>`. Codex uses `resume --last`.
