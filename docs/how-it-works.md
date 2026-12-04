# 🔭 How it works

What's goin' on under the hat: how Corral knows an agent is waiting, where it keeps its notes, and what it leaves on your tmux sessions.

- [Hooks and status](#hooks-and-status)
- [The notifier](#the-notifier)
- [State directory](#state-directory)
- [Git commands](#git-commands)
- [The tmux tags](#the-tmux-tags)
- [Each agent gets its own pen](#each-agent-gets-its-own-pen)
- [Sending word back](#sending-word-back)
- [Known limitations](#known-limitations)

For the original design and the reasons behind it, see [design.md](design.md).

## Hooks and status

Status comes from hooks injected **per launch**, so nothing is written to your global Claude or Codex configuration:

- **Claude**: `--settings '<json>'` adds `Notification`, `Stop` and `UserPromptSubmit` hooks that call the notifier with `needs-attention`, `idle` and `working`. A `SessionStart` hook writes only the [inbox](#sending-word-back), no status.
- **Codex**: `-c 'notify=[...]'` runs the notifier when a turn completes. If your `~/.codex/config.toml` has its own `notify` command, it is read and **preserved**: the notifier records the status and then runs your command with the original payload.

No hook data? Corral falls back to reading the screen:

- Without hook data (a provider with `hooks: {"type": "none"}`, or hooks that haven't fired), status falls back to the `waitingPatterns` regexes matched against the agent pane, and to output silence for `corral.attention.silenceSeconds`.
- A provider can also set `workingPatterns`, regexes for its on-screen busy line. When set, a match means working and no match means idle, with no silence timeout. Codex has one built in (`esc to interrupt`, from its `• Working (12s • esc to interrupt)` line).
- A Claude session launched by Corral is idle until its first hook, because its hooks report `working` on every prompt.

## The notifier

- `resources/notifier.sh` is copied to `<stateDir>/bin/notifier.sh` with mode 755.
- It writes `<stateDir>/status/<id>.json` atomically.
- It reads `CORRAL_ID` and `CORRAL_STATE_DIR` from the session environment.

## State directory

```
<stateDir>/               # ~/.local/state/corral by default
  bin/notifier.sh         # installed copy of the hook notifier
  bin/corral-cgroup.sh    # installed copy of the cgroup wrapper
  inbox/<id>.json         # live Claude messaging socket of a session (Claude only)
  sessions/<id>.json      # registry: what is needed to restore a session
  status/<id>.json        # latest hook status of a session
  status/<id>.ack         # acknowledgement of a waiting episode
```

- `<stateDir>` is `corral.stateDir`, or `$XDG_STATE_HOME/corral` when that's empty (default `~/.local/state/corral`).
- Status files of sessions that are neither live nor restorable are pruned at startup.

## Git commands

Corral runs Git with `GIT_OPTIONAL_LOCKS=0`, so background reads such as `git status` leave the index alone instead of taking an optional index lock. Commands that need to write, such as creating a worktree, still take their required locks.

## The tmux tags

Corral brands its cattle with tmux user options, so plain tmux can see everything (try `tmux show-options -t <session> | grep @corral_`):

- On each managed session: `@corral_managed`, `@corral_id`, `@corral_provider`, `@corral_worktree`, `@corral_repo`, `@corral_branch`, `@corral_base`, and `@corral_hooks` (the provider's hook type).
- On the agent pane: `@corral_agent`, plus `remain-on-exit on` so an exited agent stays visible and can be restarted.
- On grouped `<session>-view-N` sessions, created when you open a window in its own terminal ("Open Window in Own Terminal"): `@corral_view`.
- Globally, once per tmux server: `@corral_server_init` (see [configuration.md](configuration.md#tmux-options-and-your-tmuxconf)).

## Each agent gets its own pen

On Linux with a systemd user manager, every agent session gets its own delegated cgroup, so a job runner the agent starts can fence off and measure each job's memory:

- The agent starts through `<stateDir>/bin/corral-cgroup.sh`, which runs it in a systemd user scope named `corral-<CORRAL_ID>.scope`, created with `Delegate=yes`.
- Inside the scope, the agent sits in a `supervisor` leaf cgroup, and `memory` is enabled in the scope's `cgroup.subtree_control`. A job runner can create sibling cgroups of `supervisor` (for example `job-1`), move a job in, and read `memory.peak`, `memory.events` and the rest after the job ends.
- The scope's cgroup directory (for example `/sys/fs/cgroup/user.slice/.../corral-<id>.scope`) is exported to the agent as `CORRAL_CGROUP_PARENT`, and recorded on the tmux session as the user option `@corral_cgroup_parent`.
- New, restarted, resumed and restored sessions all get this. When the scope is still alive (a job is still running in it), the restarted agent joins the existing scope's `supervisor` instead of making a new one.
- Windows and splits Corral opens in a session whose agent runs in a scope join that scope too: the `setup` window, New Window, New Window in Own Terminal, the Split commands and Open Shell Beside Agent. They only join, never create. The `setup` window opens right after the agent starts, so it waits up to about 3 seconds for the scope and its `supervisor` to appear; the other windows don't wait. If there's no scope to join, the shell starts plainly.
- Apart from the `setup` window (it opens before the agent has recorded its scope), only sessions with a scope (the session option `@corral_cgroup_parent` is set) get joining windows, and only those windows run `$SHELL -l` from VS Code's environment instead of tmux's `default-shell` or `default-command`. In a session without one (an adopted session, one started before this feature, one whose agent started without a scope), New Window and the Split commands open tmux's default shell, as they always did. An agent that starts without a scope clears `@corral_cgroup_parent`, so it never names a scope that's gone.
- Ctrl-Z in a wrapped pane does nothing, as it does in a pane tmux started directly: the wrapper resumes the command at once.
- Windows and panes made with tmux keys (`prefix c`, `prefix %`) don't join. Start jobs from the agent's own shell or a window Corral opened.
- Corral never stops the scope: not on Kill Session, cleanup, or worktree removal. A detached job outlives its agent and its session; the scope ends when its last process exits. Check on it with `systemctl --user status corral-<id>.scope`.
- Lingering: without `loginctl enable-linger`, logging out of your last login session stops your systemd user manager, and the scopes with it (the same holds for tmux started under it). Run `loginctl enable-linger` if jobs must survive a logout.

Where it can't work (macOS, no systemd user manager, a container without delegation, a failing `systemd-run --user`, or no `memory` controller), agents start exactly as before, without `CORRAL_CGROUP_PARENT`. Corral checks once at activation and writes one line to the Corral output channel:

```
cgroup delegation unavailable (<reason>); agents start without CORRAL_CGROUP_PARENT
```

The wrapper also falls back to a plain start by itself if anything fails at launch time, so a launch never fails because of the cgroup. To see its reasons, run it by hand with `CORRAL_CGROUP_DEBUG=1` outside tmux, for example `CORRAL_CGROUP_DEBUG=1 sh <stateDir>/bin/corral-cgroup.sh <id> -- true`; they go to stderr. Sessions started before this feature keep running without a scope until restarted.

When the startup check passes but sessions still start without a scope, look at the tmux server's environment. The startup check runs in VS Code's environment; the wrapper runs in the tmux server's, which comes from whoever started the server. If that server was started without `XDG_RUNTIME_DIR` or a user bus (it happens with some Remote-SSH setups), every launch falls back silently. `tmux show-environment -g XDG_RUNTIME_DIR` shows what the server has. `CORRAL_CGROUP_DEBUG=1` in VS Code's environment reaches the wrapper only if Corral started the tmux server. `tmux set-environment -g CORRAL_CGROUP_DEBUG 1` always works: from then on, a pane started through the wrapper prints the wrapper's reasons at its top when it falls back, before the agent or shell starts (the agent may draw over them). Undo with `tmux set-environment -gu CORRAL_CGROUP_DEBUG`. Running the wrapper by hand from a window of that tmux server also sees the server's environment; there, use `--join-only "$CORRAL_ID"` so the agent's recorded scope is left alone: `CORRAL_CGROUP_DEBUG=1 sh <stateDir>/bin/corral-cgroup.sh --join-only "$CORRAL_ID" -- true`.

## Sending word back

Claude Code gives its hooks a messaging socket (`CLAUDE_CODE_MESSAGING_SOCKET` and `CLAUDE_CODE_MESSAGING_TOKEN`), but the socket path changes every time `claude` restarts. So a job started before Restart Agent, a resume or a reboot restore would report to a dead socket. Corral keeps a stable address per session instead:

- `<stateDir>/inbox/<CORRAL_ID>.json` (that is, `$CORRAL_STATE_DIR/inbox/$CORRAL_ID.json`) names the socket and token from the latest Claude hook in that session, so normally the `claude` running there now:

  ```json
  {"socket":"/run/user/1000/cc-socks/12345.sock","token":"<token>","ts":1764800000000}
  ```

  `ts` is when it was written, in milliseconds since the epoch.
- The notifier writes it atomically with mode 0600 on every Claude hook, including a `SessionStart` hook Corral adds, so it is refreshed on start, resume, restore and every turn.
- It is deleted with the session's status when the session is cleaned up.
- It can go stale: after `claude` exits, the file keeps naming its dead socket until the next `claude` in the session runs a hook. A sender must handle a failed connection (the fallback is in [configuration.md](configuration.md#for-job-runner-authors)).
- Claude only: Codex and other providers get no inbox file.

Any process holding `CORRAL_ID` and `CORRAL_STATE_DIR` (a job, a worker) can read the file at the moment it wants to send. See [configuration.md](configuration.md#for-job-runner-authors).

## Known limitations

- **Codex has no `--session-id`.** A resumed Codex session uses `resume --last`, so two Codex sessions on one worktree may resume the same conversation. Use one Codex session per worktree.
- **Fallback patterns track the CLIs' screen text.** The built-in `waitingPatterns` and `workingPatterns` were checked against claude 2.1.333 and codex-cli 0.172.0 (fixtures in `test/unit/fixtures/`). A CLI update that rewords its prompts can break them; recapture the fixtures and adjust (see "provider fallback patterns" in [manual-test.md](manual-test.md)).
- **Future work:** pasting images into a session, sending a file or selection to a session, and a markdown view of responses are not implemented.
