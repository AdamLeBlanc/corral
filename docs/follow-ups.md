# Follow-ups (deferred review findings)

The per-task and final reviews found these minor issues and deliberately deferred them. None of them blocks use, so triage them when convenient.

## Worth doing soon
- **Ctrl+B in panel terminals.** A tmux terminal moved into the panel loses Ctrl+B passthrough, because the `corral.tmuxTerminalFocused` context key uses tab visibility. Fix: set the key to "our terminal is `activeTerminal`" and keep the visibility check for "watched" only. (`src/terminals/terminals.ts`, `updateFocus`)
- **Leftover view sessions.** Grouped `-view-N` sessions survive a window reload, because transient terminals never fire close. Fix: on activation, kill `@corral_view` sessions with `session_attached == 0`.
- **Branch deletion after removal.** "Remove worktree and delete branch" uses `git branch -d`, which fails on an unmerged branch after the user has already accepted the unpushed warning. Use `-D` in that case. Also consider removing the worktree before killing the session and dropping the registry entry, so a failed removal doesn't leave an orphan.
- **Pin menu.** Pinning is offered for unmanaged sessions only. A managed session from another repo can't be pinned.
- **tmux without a UTF-8 locale.** When tmux runs without a UTF-8 locale (for example `LANG=C`), it escapes the U+001F field separator Corral uses in its tmux format strings, so parsing tmux output breaks (17 integration tests fail with `LANG=C`). Fix: use a printable separator, or force a UTF-8 locale (or `tmux -u`) when invoking tmux. (`src/tmux/`)

## Verify in the manual pass (`docs/manual-test.md`)
- ~~Fallback `waitingPatterns` match real prompts.~~ Verified 2026-12-01: Codex's old patterns matched nothing and were replaced; Claude gained the folder-trust prompt.
- ~~`claude --resume <unknown-id>` exits non-zero.~~ Verified: interactive mode exits 1. Still open: the fresh fallback with `--session-id <corral_id>` when the id is already in use.
- ~~Claude's 60 s reminder carries `notification_type: "idle_prompt"`.~~ Verified (permission prompts carry `permission_prompt`).
- Interrupting a Claude permission prompt with Esc fires no Stop hook, so the session stays `needs-attention` until the next prompt. Acceptable (Claude is asking what to do instead), but note it.

## Polish / low risk
- **tmux layer:**
  - `getOption` returns null for an empty value.
  - `scopeArgs` silently omits `-t`.
  - `setHook`, `capturePane` and `select*` are untested.
  - `applyServerDefaults` isn't retry-safe after a mid-way failure.
  - `newGroupedSession` tags the session by `<name>:` (safe, but it's a name target).
- **State and notifier:**
  - There is no status whitelist or shape validation on read.
  - The `${file}.tmp.${pid}` temp name collides on concurrent same-file writes in one process.
  - An empty `HOME` gives a relative state dir.
  - `installNotifier` doesn't re-chmod an identical file.
- **Providers:**
  - `mergeProviders` shallow-copies the builtins.
  - The hooks-override and duplicate-id merge cases are untested.
- **Git:**
  - A `mergeBase` failure silently falls back to `HEAD`.
  - `parseNvidiaSmi` gives NaN for `[N/A]`.
  - `showFileAtRef` swallows every error and decodes as utf8.
  - `repoRootOf` is wrong for bare repos or `--separate-git-dir`.
- **Status model:**
  - `buildAppModel` mutates `StatusTracker`, which deserves a doc comment.
  - Output in a split pane moves `window_activity`, so a hook-less session can re-badge after a reload.
  - When the working override expires on an unacked idle session, it re-notifies.
- **Refresher:**
  - A git-refresh race can leave repos stale for up to 10 s.
  - Waiting regexes are recompiled every tick.
  - `gitEmitter` is never disposed.
  - A failed `installNotifier` is only logged.
- **Terminals:**
  - `prefixIsCtrlB` is computed once.
  - After a rename, survivor matching is by name only, and the old terminal tab keeps the old name.
  - `tabGroups.onDidChangeTabs` causes `setContext` churn.
- **Commands:**
  - `reg` swallows `refreshNow` errors.
  - `openSession` on a pane node selects the window but not the pane.
  - "Reveal in OS" is a no-op on a remote workspace.
  - `validateRefFormat` reports any git failure as an invalid name.
  - A snapshot error after a successful launch reports "failed".
  - Kill matches view sessions by name prefix only.
  - Pruning is untested; extract an `idsToPrune` helper.
- **Worktree setup:**
  - A missing link source lands in the same `skipped` bucket as an existing target.
  - Nested `.git` entries (submodules) aren't ignored.
  - `../` or absolute paths in repo config aren't constrained.
- **Restore:**
  - The live-id guard isn't atomic against a concurrent restore.
  - Restoring a worktree with several entries gives one toast per failure.
  - The happy resume path is untested.
- **Worktrees view:**
  - `setBase` is untested.
  - Description stats follow the Changes mode.
  - `forget()` resets the generation counter, which can collide on a remove/re-add with a fetch in flight.
- **Dead code:**
  - `setupCommandArgv` is unused.
  - `TmuxClient.isServerRunning` is used only by tests.
