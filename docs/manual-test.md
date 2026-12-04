# Manual tests

## Terminals and Ctrl+B passthrough

- Click a session in the Sessions view: an editor terminal attaches. Clicking again focuses the same terminal.
- Close the terminal: `tmux ls` is unchanged (the session is still running).
- In the session terminal, press Ctrl+B then `c`: a tmux window is created.
- In a plain (non-tmux) terminal, Ctrl+B behaves as it does without the extension: VS Code sends it to the shell (in bash that's cursor-back, or a bell on an empty line), not to the sidebar. With **Developer: Toggle Keyboard Shortcuts Troubleshooting** on, the log shows `corral.sendPrefix` was not matched.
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
- Adopt: with an unmanaged tmux session (`tmux new -s manual`), right-click, Adopt Session as Managed, pick a provider and worktree. The session gains the managed menus, `tmux show -t manual @corral_managed` prints 1, and `<stateDir>/sessions/<id>.json` exists.
- Pin / Unpin: an unrelated session under "Other tmux sessions" moves into the main list after Pin, and back to "Other" after Unpin.
- From the command palette (no node), each command uses the focused tmux terminal's session, or asks which session/window/pane.

## New agent session

- Click the `+` in the Sessions view title and create a session on new branch `feat/demo`: no session-name prompt appears, the session is named `demo`, the worktree is at `<repo>.worktrees/feat-demo`, the `.env` is copied, the agent starts in an editor terminal, and `tmux show -t <s> @corral_provider` is correct.
- A session on the repo's main worktree is named `<repo>-main`, and a second session with the same name gets `-2`.
- The GPU picker states the exact value of each item ("CUDA_VISIBLE_DEVICES unset", "=0", "empty: hides every GPU"), and typing "gpu" in it does not bring up "CPU only". GPU items show `used by: <session>` for GPUs claimed by other sessions.
- Run `printenv CUDA_VISIBLE_DEVICES; echo "exit=$?"` in a "shell beside agent" pane: it matches the pick (exit=1 for "All GPUs", an empty line and exit=0 for "CPU only", the index for a GPU). The session's description in the Sessions view shows `GPU 0` or `CPU only` (nothing for "All GPUs").
- Start from an orphaned worktree (listed first, described `orphaned`): no setup runs and no files are copied.
- Start a second agent on the same worktree: a modal warns, and "Launch anyway" proceeds.
- "Choose base…" asks for a base branch; plain "New worktree…" uses the current branch. Escape at any step creates nothing.
- Branch names that git rejects (`a..b`) or that already exist are refused in the input box.
- Remote branches: in a repo with a branch that exists only on `origin` (push it from another clone first), run New agent session: a "Fetching remotes…" message shows in the status bar before the picker opens, then the picker lists the remote-only branch after the local ones. Picking it creates a worktree on a local tracking branch (`git -C <worktree> rev-parse --abbrev-ref @{u}` prints `origin/<branch>`), and the branch no longer appears as a remote choice. With the remote unreachable, a "Could not fetch remotes" warning appears and the picker still opens, using the last-fetched remote branches.
- Pull requests (needs `gh auth login` and a GitHub repo with open PRs): the picker lists `#<n> <title> (PR)` with `<author> · fork` or `<author> · branch` after the worktrees. Worktrees and branches that belong to a PR also end in `(PR)`, and typing `PR` in the picker narrows the list to them.
- Same-repo PR: picking it creates a worktree on the PR's branch, and `git -C <worktree> rev-parse --abbrev-ref @{u}` prints `origin/<branch>`. The session is named after the branch's last segment. The branch is not also listed as a remote branch.
- Fork PR: picking it creates a worktree on the contributor's head branch, as `gh pr checkout` names it, and the Changes view shows only the PR's files. `git config --get-all remote.origin.fetch` is unchanged. Run New agent session again: the PR is no longer listed on its own, and its worktree row says `PR #<n>`. Remove the worktree: with no commits of your own there is no warning; after one local commit it says `1 unpushed commit(s) will be lost`. Offline, it says `<n> commit(s) not on <base>` and that commits made here and not pushed will be lost. With two fork PRs that share a head branch name (both `patch-1`), check out one, then the other: the second lands on `<owner>/patch-1`, each worktree row names its own PR, and neither PR row disappears for the other.
- Make the PR's worktree directory (`<repo>.worktrees/<branch with / as ->`) non-empty, then pick that PR: an "already exists" error appears, and no new branch or worktree is left behind.
- With `gh auth logout` (or `gh` off the `PATH`), the picker opens with no PR items and no error popup.

## Attention

- When Claude asks a permission question: the bell icon on the session, the Sessions view badge, the `$(bell) N` status-bar item, and an "<name>: needs your input" notification appear. Focusing the session terminal clears them.
- When Codex finishes a turn: the notification reads "<name>: finished — your turn".
- Reload the window while a session is waiting: no notification fires (the badge and status bar still show it).
- A session that becomes waiting while its terminal and the window are focused is acked immediately, with no notification.
- Ctrl+Alt+N (Cmd+Alt+N on macOS) opens the longest-waiting session; repeated presses cycle through the waiting sessions. With none waiting it shows "No sessions waiting". Clicking the status-bar item does the same.
- With `corral.attention.includeUnrelated` off, an unrelated waiting session is not counted, notified or opened by Ctrl+Alt+N; turning it on includes them.

## Human check: provider fallback patterns (needs authenticated CLIs)

Done on 2026-12-01 for claude 2.1.333 and codex-cli 0.172.0: fixtures are in `test/unit/fixtures/` and `test/unit/config/waitingPatterns.test.ts` checks them. Repeat after a CLI update that changes its prompts.

Verify the `BUILTIN_PROVIDERS` fallback `waitingPatterns` against the real CLIs:

1. Launch a real Claude session and a real Codex session via the extension.
2. Trigger a permission prompt in each, for example by asking it to run `ls`.
3. Copy the prompt lines from `tmux capture-pane -p -t <agent pane>` into `test/unit/fixtures/claude-prompt.txt` and `test/unit/fixtures/codex-prompt.txt`.
4. Add a unit test asserting the builtin `waitingPatterns` match those fixtures, and adjust the patterns in `BUILTIN_PROVIDERS` until they do.

## Worktrees view

- Every state appears: main, active (`● active`), restorable (`⟲ restorable`), and orphaned (grouped under `Orphaned (N)`, dimmed `circle-outline` icon). Descriptions show `+<changed> ↑<ahead> ↓<behind>`.
- Changes lists M/A/D/U (and renames). Clicking opens a correct side-by-side diff against the merge-base with the base branch: left is the base version, right is the editable working file. A deleted file shows an empty right side, an untracked or added file an empty left side. This also works for a branch containing a slash (`feat/x`).
- The toggle on the Changes node switches between `vs <base>` and `uncommitted` and the list updates.
- Edit a file in an expanded worktree: after about a second the Changes list and `+N` count update. Collapse the worktree and edit again: no refresh happens.
- With two repos open, expand a worktree and a folder in its Files, then collapse the repo. Create a file in that folder and expand the repo again: the new file is listed, and later edits refresh it again.
- Files shows everything on disk except `.git`, with gitignored entries dimmed; folders load when expanded (try `node_modules` and a symlinked folder). Clicking a file opens it for editing.
- "Add to Workspace" adds the worktree folder. "Open in New Window", "Reveal in File Explorer" and "Copy Path" work.
- "Change Base Branch…" on a worktree with a live session updates `tmux show -t <s> @corral_base` and the `+/↑/↓` numbers; on a worktree without a session the choice persists across a window reload.
- "Show Session Changes" on a managed session in the Sessions view reveals and expands that worktree's Changes node.
- A repo that is not open in the window does not appear.

## Cleanup

- Kill Session on a managed session with a removable worktree offers 3 choices: Keep worktree, Remove worktree, Remove worktree and delete branch. Dismissing the dialog (Escape) keeps the worktree, and it then shows as orphaned in the Worktrees view.
- Kill Session on an unmanaged session asks "Kill tmux session <name>?" and kills it. Any `<name>-view-N` grouped sessions are killed too.
- Kill Session on the main worktree's session, or on a session whose worktree has another live session, only asks to confirm the kill (no removal choices).
- "Remove worktree and delete branch" on a dirty worktree (uncommitted file, or an unpushed commit) shows "N uncommitted change(s) and M unpushed commit(s) will be lost." first. Confirming removes the worktree and the branch.
- Break the safety check (for example corrupt the worktree's `.git` file) and kill its session: the dialog still warns "Could not check for uncommitted or unpushed work."
- Removing an orphaned or restorable worktree from the Worktrees view ("Remove Worktree" in its context menu) works, and its registry entries disappear. It is refused with "Kill its sessions first" while a session is live, and is not offered on the main worktree.
- Delete a worktree directory by hand while its session runs: the views don't error, Changes is empty, and killing the session doesn't offer removal of the missing directory.
- Status pruning: create `<stateDir>/status/stale-id.json`, reload the window; the file is gone, while status files of live and restorable sessions remain.

## Reboot recovery

1. Launch 2 managed sessions in different worktrees: one Claude, one Codex (give one a GPU selection so `CUDA_VISIBLE_DEVICES` is set). Exchange a message with each agent.
2. Simulate a reboot with `tmux kill-server`.
3. The notification "2 agent session(s) can be restored" appears once (not again until the window is reloaded), with "Restore all" and "Show". "Show" focuses the Sessions view and expands the `Restorable` group. The Worktrees view shows both worktrees as `⟲ restorable`.
4. "Restore all" (notification, or the inline button on the `Restorable` group) shows a progress notification and brings both back in the same worktrees, with the previous conversation (`--continue` / `resume --last`), the same session names, and the same `CUDA_VISIBLE_DEVICES`.
5. Kill the server again and use "Restore Session" on a single restorable entry (or on a restorable worktree): it comes back and its terminal opens. A provider removed from `corral.providers` shows "Provider '<id>' is not configured" and doesn't stop other restores.
6. Kill the server again and use "Dismiss" on one entry: it is removed with no confirmation and its worktree becomes orphaned.
7. Exit an agent (`/exit`) in a live session: the session shows `exited` with a Restart Agent inline button. Restart resumes the conversation in the same pane.
8. Rename a session, then `tmux kill-server`, then restore. It comes back with the new name.

## Cgroup and inbox

Needs Linux with a systemd user manager (`systemctl --user status` works), unless noted.

- Start a new Claude session. In its agent pane (or Open Shell Beside Agent), `echo $CORRAL_CGROUP_PARENT` prints a path ending in `/corral-<id>.scope`, and `cat /proc/self/cgroup` ends in `/corral-<id>.scope/supervisor`. `cat $CORRAL_CGROUP_PARENT/cgroup.subtree_control` contains `memory`. `tmux show-options -v -t <session> @corral_cgroup_parent` prints the same path.
- A job cgroup works: `mkdir $CORRAL_CGROUP_PARENT/job-1; sh -c 'echo $$ > "$1/cgroup.procs"; exec dd if=/dev/zero of=/dev/null bs=50M count=1' x $CORRAL_CGROUP_PARENT/job-1; cat $CORRAL_CGROUP_PARENT/job-1/memory.peak; rmdir $CORRAL_CGROUP_PARENT/job-1`: the peak is about 50 MB or more.
- Start a detached job in the scope (`setsid sleep 600 &` from the agent's shell), then Restart Agent: the new agent's `/proc/self/cgroup` still ends in `/supervisor` of the same scope, and `systemctl --user status corral-<id>.scope` lists the `sleep`. Same after a resume, and after `tmux kill-server` and Restore Session.
- Kill Session: the scope stays while the `sleep` runs, and disappears when it exits (`systemctl --user stop corral-<id>.scope` ends it sooner).
- Setup window: set the repo's `setup` command (`corral.worktreeSetup` or `.corral.json`) to `cat /proc/self/cgroup; sleep 30` and start a session on a new worktree. The `setup` window prints a line ending in `/corral-<id>.scope/supervisor`.
- New Window, New Window in Own Terminal, Split Pane and Open Shell Beside Agent in a managed session: `cat /proc/self/cgroup` ends in `/supervisor`, and the window opens at once. A window made with `prefix c` does not join.
- Windows Corral opens in a session with a scope run `$SHELL -l` from VS Code's environment, not tmux's `default-shell`: with `set -g default-shell /bin/sh` in tmux, New Window still opens your `$SHELL`.
- In a session without a scope (adopt a plain tmux session, or `tmux set-option -u -t <session> @corral_cgroup_parent` on a managed one): New Window and Split Pane open tmux's default shell at once, with no blank wait.
- Ctrl-Z does nothing: press it in the agent pane, and in `sleep 100` started through the wrapper (`sh <stateDir>/bin/corral-cgroup.sh --join-only "$CORRAL_ID" -- sleep 100` from a window Corral opened). The command keeps running, nothing is printed, it isn't started a second time (`ps -t <pane tty>` lists one `sleep`), and Ctrl-C still ends it.
- On a host without systemd (macOS, or a container): sessions start as before, `CORRAL_CGROUP_PARENT` is unset, and the Corral output channel shows one `cgroup delegation unavailable (<reason>); agents start without CORRAL_CGROUP_PARENT` line per window load.
- Inbox: in a Claude session, `<stateDir>/inbox/<CORRAL_ID>.json` exists with mode `-rw-------` and names a `socket` under `/run/user/<uid>/cc-socks/`. Restart Agent: the file's `socket` and `ts` change. A Codex session has no inbox file. Clean up the session: the file is gone.

## Packaging and install

- Build the VSIX with `npm run build && npm run package`, then `code --install-extension corral-0.1.0.vsix` and reload the window.
- After activation, `ls -l <stateDir>/bin/notifier.sh` shows mode `-rwxr-xr-x`, even if the packaged copy lost its mode.
- Run every section of this file end to end, including the provider fallback patterns check.
