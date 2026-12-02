# 🔭 How it works

What's goin' on under the hat: how Corral knows an agent is waiting, where it keeps its notes, and what it leaves on your tmux sessions.

- [Hooks and status](#hooks-and-status)
- [The notifier](#the-notifier)
- [State directory](#state-directory)
- [Git commands](#git-commands)
- [The tmux tags](#the-tmux-tags)
- [Known limitations](#known-limitations)

For the original design and the reasons behind it, see [design.md](design.md).

## Hooks and status

Status comes from hooks injected **per launch**, so nothing is written to your global Claude or Codex configuration:

- **Claude**: `--settings '<json>'` adds `Notification`, `Stop` and `UserPromptSubmit` hooks that call the notifier with `needs-attention`, `idle` and `working`.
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

## Known limitations

- **Codex has no `--session-id`.** A resumed Codex session uses `resume --last`, so two Codex sessions on one worktree may resume the same conversation. Use one Codex session per worktree.
- **Fallback patterns track the CLIs' screen text.** The built-in `waitingPatterns` and `workingPatterns` were checked against claude 2.1.333 and codex-cli 0.172.0 (fixtures in `test/unit/fixtures/`). A CLI update that rewords its prompts can break them; recapture the fixtures and adjust (see "provider fallback patterns" in [manual-test.md](manual-test.md)).
- **Future work:** pasting images into a session, sending a file or selection to a session, and a markdown view of responses are not implemented.
