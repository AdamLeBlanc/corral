# 🗺️ Phase 2: the trail ahead

Date: 2026-12-02
Status: approved; every feature is filed as an issue (not an implementation plan)

Where the herd heads next: the features planned after the current backlog, how they fit together, and why. Each feature is tracked as a GitHub issue in the `Phase 2` milestone. Commands, settings, paths and JSON are literal.

Phase 2 is designed in four groups. Group 1 comes first because it introduces two shared pieces the others build on: the **task record** (#52) and the **snapshot helper** (#53).

## The trail map (plan at a glance)

| Group | Feature | Issue | Priority | Roadmap wave |
|---|---|---|---|---|
| 1. Riding together | Task record (shared) | #52 | high | 6 · Phase 2: riding together |
| | Second opinion, with the snapshot helper | #53 | high | 6 |
| | Review findings as diff comments | #54 | medium | 6 |
| | Hand off | #55 | high | 6 |
| | Bake-off | #56 | low | 6 |
| 2. Crossing trails | Overlap nudge and Check Conflicts With… | #58 | high | 7 · Phase 2: crossing trails |
| | Combined worktree | #59 | low | 7 |
| 3. Talking across the fire | Show Last Reply | #61 | high | 8 · Phase 2: talking across the fire |
| | Context basket | #62 | high | 5 · Talk back, ahead of #39 and #41 |
| 4. Keeping the tally | Checkpoints | #63 | high | 9 · Phase 2: keeping the tally |
| | History | #64 | low | 9 |

The waves live on the Corral roadmap project, after the current backlog (waves 0–5). Existing issues that change shape: #39 (diff comments) and #41 (screenshot) now add to the context basket instead of sending on their own.

What depends on what:
- #52 → #53, #55, #56, #59, #64.
- #53 → #54, #58 (Check Conflicts With…), #63.
- #38 (first prompt and paste helper) → #53, #55, #56, #59, #62.
- #62 → #39, #41.

## Group 1: Riding together (second opinion, hand off, bake-off)

Tracked in #52 (task record), #53 (second opinion and snapshot helper), #54 (review findings), #55 (hand off) and #56 (bake-off).

### Why saddle up

Corral is a fun, wanted tool, and the team's bar for new features is "yeah, I'd use that". It isn't driven by a pain point. These three features let a human bring a second agent onto work that a first agent started:

- **Second opinion:** another agent reviews an implementation.
- **Hand off:** another agent picks up a task, for example when a provider runs out of usage or an agent is stuck.
- **Bake-off:** several agents attempt the same task from the same base, and the human keeps one.

A human starts every step. No agent starts, reads or types into another agent (the agent boundary, #49).

### Goals

- Start a reviewer on a session's work in a few clicks, with the task and diff already in its prompt.
- Start a new agent on an existing task with a hand-off package the human can see and trim, even when the outgoing agent can't produce anything.
- Run one task through several agents at once and compare the attempts side by side.
- Give Corral a durable record of what a session is for, and of how sessions relate, that outlives the sessions.

### Non-goals

- Automatic review-and-fix loops, or anything that sends text to an agent without a human click.
- Corral calling model APIs. Any summarizing is done by a CLI agent the user picks.
- Picking a bake-off winner, or merging attempts automatically.
- Restoring one provider's conversation inside another. A hand-off starts a new conversation with transferred context.
- Sandboxing or fencing agents (decided earlier; see #50). "Review, don't change" is advice in a prompt, not an enforced restriction.

### Anti-goals

- A review whose code changes underneath it.
- A hand-off that only works when the outgoing agent is healthy and has usage left.
- Losing what a bake-off was once you removed the losing attempts.
- State that two VS Code windows can corrupt by writing the same file.

### Fences already built (constraints)

- No background service. Every window works out state on its own, from tmux and the state directory (`docs/design.md`, Approaches).
- State files are written atomically (`src/state/atomic.ts`). Registry entries are keyed by `corral_id` and deleted on kill (`src/state/registry.ts`).
- Never edit the user's global agent config. Agent options are per launch.
- No change may modify the user's index, working tree or branch refs unless the user explicitly asks.

### Who rides first (dependencies)

Phase 2 is planned to start after the current backlog, so these are treated as **landed prerequisites**, not work this design has to absorb. #38 is a hard prerequisite: without it, tasks have no text and nothing can deliver a first prompt. #33–#36 are soft: their data is used when present.


- **#38** (task description as the first prompt, `promptArgs`): the task text is entered here, and a reviewer's or hand-off agent's first prompt is delivered by the same mechanism.
- **#33 / #34** (richer hooks): record each session's `transcript_path` and session id. Hand off needs them for the transcript part of the package.
- **#35** (finish summary): its last-message text is part of the hand-off package when available.
- **#36** (diff size on rows): the bake-off rows reuse it. Without it, rows show the changed-file count only.
- **#39** and **#62** (diff comments, sent through the context basket): the review findings follow-up (#54) uses them.

### Trails considered (approaches)

#### Where the task record lives

- **A. More fields on the registry entry** (`task`, `from`, `group`). Smallest change. But a bake-off's title is copied into every entry, and everything is lost when the sessions are killed, so history would need new storage later, and a bake-off forgets the attempts you removed.
- **B. A task folder that sessions point to (chosen).** Tasks outlive sessions, so history becomes "list the tasks". The folder is a natural home for hand-off packages and review findings. Each file has exactly one writer, which fits the no-background-service, many-windows model.
- Ruled out: tmux tags alone, because they don't survive a reboot.

#### Where the reviewer looks

- **A. The same worktree, live.** No setup, and it sees uncommitted work. But the code can change under the reviewer, and a reviewer that "fixes" something edits the real branch.
- **B. A frozen snapshot in a throwaway worktree (chosen).** Stable, and reviewer edits are harmless. It costs a worktree and a setup run. The snapshot code is reused by Check Conflicts With… (#58) and checkpoints (#63).

#### How review findings come back

- **A. Through the reviewer's terminal (chosen for the first version).** Useful as soon as #38 lands.
- **B. A findings file shown as diff comments (#54).** Depends on #39, and on agents writing a fixed format reliably.

### Design

#### Task record

```
<stateDir>/tasks/<taskId>/
  task.json          # written once, at creation
  <corralId>.json    # one per session in the task
```

`task.json`: `version`, `id`, `title`, `prompt` (the task text, may be empty), `repo`, `baseRef` (as chosen, e.g. `main`), `baseCommit` (the resolved SHA at creation), `kind` (`single`, `bakeoff`, or `combine` from #59, which adds a `sources` list), `createdAt`.

`<corralId>.json`: `version`, `corralId`, `taskId`, `role` (`implement`, `review`, `handoff`, `attempt`), `from` (the source `corralId`, for review and hand-off), `snapshotRef` (review only), `provider`, `branch`, `worktree`, `createdAt`, `closedAt` (set when the session is killed through Corral), and `outcome` (`kept` or `discarded`, written by the bake-off).

- **Writers:** the window that launches a session writes its session file, and the task file if it's new. The window that kills the session through Corral writes `closedAt`. Two windows never write the same file under normal use.
- **Links:** the registry entry gains `taskId`, and the session gains a `@corral_task` tmux tag. Restore re-applies the tag.
- **Created by:** New Agent Session (#38) creates a task when it creates a new worktree, or when the user types a task description. Its title is the description's first line, or the branch name when the description is empty.
- **Joining an existing task:** "New session here" on an existing worktree with no description typed joins the task of that worktree's most recent session (found through its session files), with role `implement`. Typing a description starts a new task. This keeps one piece of work as one task across a kill and relaunch, with no extra prompt step.
- **Sessions from before this feature,** with no `taskId`, get a task created on demand when one of these features needs it. Its title is the branch name, and it has no prompt.
- **Retention:** tasks are kept until deleted. History (#64) owns the retention rules and the delete action; until it ships, a task folder with no live session and no registry entry is kept on disk but not shown anywhere.
- **Reading:** a missing or unreadable task file degrades to "no task", never to an error dialog. Unknown `version` values are ignored for writing and read as far as they parse.

#### Snapshot (shared helper)

Captures a worktree's current state, uncommitted and untracked-but-not-ignored files included, as a commit under a hidden ref, without touching the worktree, its index or its branch:

- **Ref name:** `refs/corral/snapshots/<id>`.
- **Mechanism:** the builder chooses. The likely route is a temporary index file (`GIT_INDEX_FILE`), `git add -A`, `write-tree` and `commit-tree` with `HEAD` as the parent, then `update-ref`. Any route must leave the user's index and working tree untouched, which a test asserts.
- **Not pushed by default:** a normal `git push` doesn't push `refs/corral/*`. The docs mention that `git push --mirror` would push it.
- **Ref removal:** a snapshot ref is deleted when the worktree created from it is removed through Corral. Checkpoints (#63) keep their own refs, under `refs/corral/checkpoints/`, with their own retention.

#### Second opinion (first version)

1. **Starting it:** "Get Second Opinion" on a managed session row or a worktree row asks for a provider, then for an optional review focus (free text, e.g. "security" or "check the migration").
2. **Snapshot and worktree:** Corral snapshots the source worktree. It creates a throwaway worktree at the snapshot with a detached HEAD (`git worktree add --detach`), under the normal worktree root, named after the source branch with a `-review-N` suffix.
3. **Setup:** worktree setup (`copy`, `link`, `setup`) runs as for any new worktree, so the reviewer can run tests.
4. **Records:** Corral creates a `review` session file in the source session's task, with `from` and `snapshotRef`.
5. **The reviewer's first prompt** (via #38's mechanism) contains:
   - the task title and prompt, if any;
   - the base commit and the snapshot commit, with the instruction to inspect the change with git itself (`git diff <baseCommit>`);
   - the focus, if any;
   - "review only; don't change files".

   The diff isn't pasted into the prompt, which avoids size limits. The prompt text is a built-in template. Making it configurable is a follow-up.
6. **Labels in the views:** the reviewer session and worktree say they're a review of the source session (e.g. description `review of feat-login`).
7. **Closing:** killing the reviewer offers the normal cleanup dialog with **Remove worktree** as the default, and no branch to delete (detached). Removing it also deletes the snapshot ref.

Findings are read in the reviewer's terminal. Nothing is sent to the implementer automatically.

**Findings as diff comments (#54, depends on #39 and #62):** the prompt also asks the reviewer to write findings to a file in a fixed format (file, line, severity, text). Corral shows them as comments on the source worktree's diff, which makes them basket items. The human deletes what they disagree with and sends the rest with Send to….

#### Hand off

1. **Starting it:** "Hand Off" on a managed session row asks for the target provider.
2. **Building the package.** Corral builds a hand-off package and opens it in an editor tab for the human to read and edit. Nothing is sent until the human confirms.
3. **The floor.** Whatever else happens, Corral can always build this part itself, with no agent involved:
   - task title and prompt;
   - branch, base commit, and commits since the base (`git log --oneline`);
   - a summary of changed files, plus uncommitted and untracked files;
   - the source agent's last message, when #35 recorded one;
   - a pointer to the source transcript file, when #33/#34 recorded one.
4. **Other ways to build it: deliberately left open.** The issue lists them as options to investigate closer to build time:
   - include the full transcript, or a trimmed tail of it;
   - pass the material through a lighter CLI agent the user picks, to compact it (Corral launches a CLI and never calls a model API);
   - ask the source agent for its own summary when it's still able to answer;
   - others found during the investigation.

   The same applies to the format and exact storage of the package beyond "local, under the task folder" (e.g. `tasks/<taskId>/handoff-<n>.md`).
5. **Where the new agent works:** in the same worktree. Corral starts it with a first prompt that points at the package file rather than inlining it. The issue leaves open whether the file is copied into the worktree (git-excluded) so the agent can read it without a permission prompt; #41 has the same open question.
6. **The old session** is never stopped automatically:
   - At hand-off, Corral offers to stop it ("Stop the old agent" or "Leave it running").
   - While both run in the worktree, the existing "two agents on one worktree" warning applies.
7. **Records:** the new session gets a `handoff` session file in the same task, with `from` set to the source.

#### Bake-off

1. **Starting it:** "New Bake-off" follows New Agent Session (#38). Pick two or more providers (the same one may repeat), a base, and the task.
2. **Pinned base:** the base is resolved to a commit once, and every attempt starts from that commit.
3. **Attempts:** each one gets its own worktree, its own branch (`<task-slug>-<provider>`, then `-2`, `-3` for repeats) and its own setup. Each gets the task as its first prompt.
4. **Records:** one task with `kind: "bakeoff"`, and one `attempt` session file per attempt.
5. **The views** group the attempts under one bake-off node, with one row per attempt showing status, changed-file count and diff size (#36):
   ```
   ▾ 🏁 Add rate limiting (3)
       claude    ● idle      7 files  +212 −40
       codex     ◐ working   4 files  +98 −12
       claude-2  ● idle      9 files  +301 −77
   ```
   The builder decides whether the node lives in the Sessions view, the Worktrees view, or both.
6. **Comparing:** "Compare With…" on an attempt picks another attempt and lists the files that differ between the two worktrees. Each file opens in the native diff editor.
7. **Keeping one:** "Keep This One" sets that attempt's `outcome: kept`. For each other attempt, Corral offers the existing removal dialog with its warnings, and sets `outcome: discarded` on removal. Nothing is removed without that dialog.
8. **What the node shows:** live attempts only, built from the existing refresh data (sessions and registry entries carrying the task id). The tree doesn't scan task folders. When fewer than two attempts are left, the node goes away, and the remaining attempt shows as an ordinary row with "kept from bake-off: <title>" in its tooltip. Discarded attempts stay recorded on disk, so the anti-goal holds. History (#64) shows the task afterwards.
9. **Overlaps:** the overlap nudge (#58) ignores overlaps between attempts of the same bake-off. The task record makes that possible.

Out of scope for the first version: test, benchmark or cost columns, and combining parts of attempts.

### Rough terrain (edge cases)

- **No task text:** the review and hand-off prompts omit it and still work.
- **The source worktree is gone or unreadable at review or hand-off time:** show an error and create nothing.
- **Snapshot fails** (e.g. a repo in the middle of a merge): report the git error and create nothing. A half-created worktree or ref is cleaned up.
- **Partial bake-off launch** (one attempt's worktree fails): the attempts already started keep running. The failure is reported, and the bake-off shows the attempts that exist.
- **A window reloads mid-launch:** the session file is written after the tmux session exists, as the registry is today. A task folder with no sessions is harmless, and history's retention rules can tidy it.
- **A session is killed outside Corral** (plain tmux): `closedAt` stays empty. Readers treat "no live session and no registry entry" as closed.
- **Unsupported providers:** a provider without `promptArgs` gets its first prompt by paste, as #38 defines.
- **Sensitive data:** hand-off packages may contain transcript text. They stay in the state directory, are never sent anywhere by Corral, and are deleted with their task.

### Testing

- **Unit tests:**
  - task and session file read/write, including bad and missing files and unknown versions;
  - bake-off branch naming;
  - prompt templates;
  - building the hand-off floor package from fixed git and status input.
- **Integration tests (real git):**
  - the snapshot captures staged, unstaged and untracked files, and leaves the index, working tree and branch untouched;
  - the review worktree is at the snapshot commit;
  - removing it deletes the snapshot ref;
  - bake-off attempts all start at the pinned commit.
- **Recovery:**
  - restore re-applies `@corral_task`;
  - a reload during a bake-off launch leaves consistent state.
- **Manual:** a real Claude-reviews-Codex run, a real hand-off from Claude to Codex, and a two-attempt bake-off, added to `docs/manual-test.md`.

### Left to the wrangler

- The exact snapshot mechanism, within the constraints above.
- The prompt wording.
- Where the bake-off node lives, and menu placement.
- The naming of review worktrees beyond the `-review-N` suffix.
- How the hand-off package is shown for editing (an untitled document or the file itself).

### Left open on purpose (decide closer to the ride)

- How hand-off packages are generated beyond the floor, and their format.
- Whether the hand-off package is copied into the worktree for the agent to read.
- The findings file format for #54.

## Group 2: Crossing trails (overlap nudge, combined worktrees)

Tracked in #58 (overlap nudge and Check Conflicts With…) and #59 (combined worktree).

### Why saddle up

Worktrees stop agents from overwriting each other's files, but parallel branches can still collide when they're merged. Corral is the one place that sees every worktree at once, so it can give a quiet early nudge: "these two agents are editing the same thing". The author's current practice is to have an agent resolve conflicts before merging; Corral supports that without resolving anything itself.

Common practice this design leans on:
- Conflicts are cheapest to avoid early, by redirecting an agent when it drifts into another's area.
- Merge small and early, then bring the remaining branches up to date.
- The agent that wrote a branch is best placed to resolve its conflicts.
- A clean merge says nothing about whether the code works; tests on the combined result do.

### Goals

- A subtle, nearly free signal when two worktrees change the same file, including uncommitted work.
- A real conflict check between branches, when the user asks for one.
- A combined worktree that merges several branches, for testing together or as the last step before a PR.

### Non-goals

- Continuous background conflict checking (a follow-up, only if the nudge proves too shallow).
- Corral resolving conflicts, merging into the original branches, pushing, or opening PRs.
- Claiming that a file overlap is a conflict, or that a clean merge is a working one.
- A custom merge engine.
- Overlaps across repos, or with repos not open in the window.

### Anti-goals

- Constant noise: notifications for every shared file, warnings about lockfiles, or markers on pairs that overlap by design.
- Background git work that slows the machine or fights the user's git commands for the index lock.
- Any change to the user's worktrees, indexes or branch refs from a check.

### Fences already built (constraints)

- Change lists are computed today only for worktrees expanded in the Worktrees view (`src/views/worktreeData.ts`). Git data refreshes on a 10 s TTL (`src/services/refresher.ts`).
- No background service: each window computes overlaps for the repos it has open.
- `git merge-tree --write-tree` needs git 2.38 or later. Ubuntu 22.04 ships 2.34.

### Who rides first (dependencies)

- **#45** (`GIT_OPTIONAL_LOCKS=0`): background git commands must not take optional locks. Hard prerequisite.
- **#53** (snapshot helper): Check Conflicts With… uses it for worktrees with uncommitted work.
- **#52** (task record): exclusion rules read it, and combined worktrees record their sources in it.
- **#56** (bake-off): attempts of one bake-off are never flagged against each other.
- **#38** (first prompt): the combined worktree's agent prompt.
- **#43** (Re-run Setup): used after resolving a conflicted combine.

### Trails considered (approaches)

- **A. Committed work only, checked continuously.** Misses most agent work, which is uncommitted until late.
- **B. Continuous real-conflict checks on uncommitted work.** Too big for the quiet nudge wanted: most of its hard questions come from checking continuously and from combining uncommitted work.
- **C. File-overlap nudge, plus on-demand conflict checks (chosen).** The nudge is nearly free. The deep check runs only when asked. Combined worktrees merge committed work only. B's pieces stay as follow-ups.

### Design

#### Settings

```jsonc
"corral.overlap.check": "files",   // "off" | "files"
"corral.overlap.notify": false,    // notify when two worktrees first share a file
"corral.overlap.ignore": ["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "Cargo.lock", "poetry.lock"]
```

`ignore` takes globs matched against repo-relative paths. These are user settings, not `.corral.json` keys. `check` is an enum so a later `conflicts` level can be added without renaming.

#### File overlap

- **Which worktrees:** every linked worktree of each repo open in the window, with or without a live session (an orphaned worktree with unmerged work can still collide). Also the main worktree, because agents can run there. Its change list is measured against its upstream (uncommitted, untracked and unpushed), or uncommitted and untracked only when it has no upstream.
- **Change lists:** the existing branch-mode change list, computed for every included worktree on the existing git refresh, not only for expanded ones.
- **A pair's overlap** is the intersection of changed paths, minus `ignore` matches. Deleted files count. Renames are compared by current path, so a rename on one side and an edit on the other is missed; Check Conflicts With… catches it.
- **Never flagged, and shown with nothing at all:**
  - two sessions on the same worktree;
  - attempts of the same bake-off (#56);
  - a review worktree and its source (#53, through `from`);
  - a combined worktree and its sources (through `sources`);
  - a stacked pair, where one worktree's base is the other's branch.

#### What you see

```
▾ feat-login        ● claude idle   +120 −30   ⇄ fix-session
    ▸ Changes (7)
    ▾ Overlaps
        ▾ fix-session · auth.ts, session.ts
            auth.ts      ← click: diff of auth.ts, feat-login vs fix-session
            session.ts
    ▸ Files
```

- **Row marker:** `⇄ <branch>`, or `⇄ 2 worktrees` for several. The tooltip names the files and says "same file doesn't mean a conflict".
- **The Overlaps node** lists each other worktree with the shared files. A file opens the native diff editor between the two worktrees' current versions.
- **Notifications** (`notify: true`) fire once per window when a pair first shares a file, or when its set of shared files grows, with a **Show** action. Two windows on the same repo may each notify; that's rare and accepted.

#### Check Conflicts With…

- **Where:** on a worktree row, at any `check` setting, even `off`.
- **What it does:** pick one or more branches (other worktrees, local branches) or the worktree's base. It runs one real conflict check per pair:
  - using a snapshot (#53) for worktrees with uncommitted work, with no ref kept;
  - with `git merge-tree --write-tree --name-only` on git 2.38 or later;
  - with the legacy `git merge-tree <merge-base> <a> <b>` mode on older git, with weaker rename handling.
- **Results** appear in the Overlaps node, conflicting files marked, stamped with the check time and marked stale once either side changes. They aren't stored across reloads.
- **On older git**, the results carry a one-line note, "upgrade git for more accurate checks", with **Help Me Upgrade**. That starts a session with the user's last-used provider in the main worktree, prompted to upgrade git on this machine. Corral keeps no per-distro instructions, and the agent's permission prompts keep the human approving each step.

#### Combined worktree

1. **Starting it:** "Combine Branches…" on a worktree row or from the command palette:
   - pick branches in merge order (other worktrees or local branches);
   - pick a target (default: the first pick's base);
   - set a branch name (default `combine/<first>-and-<n>-more`, editable);
   - pick a provider;
   - add optional task text.
2. **Committed work only:** each pick contributes its branch tip. If a pick has uncommitted changes, Combine says so ("uncommitted work in feat-login won't be included; ask its agent to commit first") and lets the user continue or cancel.
3. **Building it:** Corral creates a normal worktree on the new branch from the target, and merges each pick in order with a merge commit naming the source branch.
4. **On a conflict:** Corral stops at the conflicting merge and leaves the worktree in that conflicted state. Later picks aren't merged.
5. **The agent always starts**, conflict or not. Its first prompt (#38) is the user's task text plus a context block:
   - what was merged, in order, and at which commit;
   - on a conflict, which pick conflicted, the conflicting files, and the picks not yet merged;
   - the task title and prompt of each merged branch (#52), when known.

   The user decides what the agent does: fix the conflicts, write prompts for the original agents, or anything else.
6. **Setup** runs after the merges when all were clean. On a conflict it's skipped, the prompt says so, and Re-run Setup (#43) runs it after the conflict is resolved.
7. **Records:** a task with `kind: "combine"` and a `sources` list (branch, commit), extending #52's schema through its `version` field.
8. **A normal worktree from then on:** the normal cleanup dialog with Keep as the default. The user may push it and open a PR, or throw it away. Both uses are first-class.

### Follow-ups (one line each; designed only if needed)

- **Continuous conflict checks** (`check: "conflicts"`): recheck overlapping pairs when an agent pauses, cached per pair of snapshot trees. This needs cross-window notification rules.
- **Uncommitted work in a combine:** decide how to include it without putting snapshot commits in a branch that may become a PR.
- **Resolve with Agent:** on a conflict, send the branch's own idle agent a prompt to update and resolve, only on click.

### Rough terrain (edge cases)

- **Different bases:** each worktree's change list uses its own merge-base. Check Conflicts With… lets git find the merge base (or `git merge-base` in legacy mode).
- **A worktree folder disappears** or git fails: its pairs are dropped from the display, never shown as overlaps. The error goes to the `Corral` output channel once.
- **Large repos:** the added cost is the change list for unexpanded worktrees on each git refresh. Snapshots happen only on demand.
- **A merge in progress in a source worktree:** Check Conflicts With… reports it and skips that worktree.
- **A combined worktree that picks another combined branch:** allowed, it's just a branch.

### Testing

- **Unit:**
  - pair overlap with ignore globs;
  - every exclusion rule;
  - the notify-once and notify-on-growth rules;
  - legacy merge-tree output parsing from captured fixtures.
- **Integration (real git):**
  - Check Conflicts With… detects a known conflict and passes a known clean pair, in both merge-tree modes, without touching the index or working tree;
  - the combined worktree with clean merges, and with a conflict at the second pick (the worktree is left conflicted, setup is skipped, and the prompt names the right files).
- **Manual:** two agents editing one file; a combine-then-PR run.

### Left to the wrangler

- Marker icons and wording.
- Where Check Conflicts With… shows progress.
- The legacy parser's details, within its documented limits.

### To verify

- [ ] Legacy `git merge-tree` output is stable enough to parse on git 2.34.
- [ ] `--name-only` output and exit codes of `merge-tree --write-tree` across 2.38+ versions.

## Group 3: Talking across the fire (last reply, context basket)

Tracked in #61 (Show Last Reply) and #62 (context basket), with #39 and #41 built on the basket.

### Why saddle up

Two small things make talking to agents nicer:
- **Reading:** an agent's answer lives in a tmux pane. Long replies scroll away, wrap badly, and markdown shows up as raw text.
- **Telling:** giving an agent context means retyping paths and line numbers, or copying pieces from three places into one prompt.

There's no felt pain behind either yet. The team found both useful in principle, and that's the bar for Phase 2.

### Goals

- Read an agent's latest reply, or its plan, as rendered markdown in an editor tab, with one click.
- Gather context from several places (code, diff comments, a screenshot, another agent's reply, a note) and hand it to one agent as one prompt.
- Bring the planned "send to session" pieces (#39 diff comments, #41 screenshot, Send Selection) together into one way of sending.

### Non-goals

- A full conversation browser (a possible follow-up).
- Sending a basket to several agents at once (a follow-up).
- Pasting images from the clipboard (still blocked for a workspace extension, as #41 says).
- Pressing Enter for the user, or sending anything on a schedule.
- Showing raw terminal scrollback as "the reply".

### Anti-goals

- A custom chat UI or webview that competes with the terminal.
- Any send the human didn't trigger. Moving one agent's words to another is fine only because the human does it (#49).
- Breaking when a provider changes its transcript format: a failed read shows "can't read this reply" and nothing worse.

### Fences already built (constraints)

- `Provider.transcript` (`src/config/providers.ts`) is parsed but unused, and neither built-in provider sets it.
- **Claude** is started with `--session-id <corralId>`, so its transcript is `~/.claude/projects/<cwd>/<corralId>.jsonl`, where `<cwd>` is the worktree path with `/` and `.` replaced by `-` (seen on this machine). Claude's `Stop` hook payload, already piped to the notifier on stdin, carries `transcript_path`.
- **Codex** has no session id in Corral today (resume uses `--last`). Its `notify` payload, already passed to the notifier, should carry `last-assistant-message` (to verify). #34's `Stop` hook has `last_assistant_message`.
- Corral sends no text into agent panes today. There's no `send-keys` or `paste-buffer` in `src/tmux/`. #38 plans the first one: a bracketed paste of the first prompt for providers without `promptArgs`.
- Workspace extension: transcripts are read on the host where the agent runs, which is right for Remote SSH and WSL.

### Who rides first (dependencies)

- **#33 / #34** (richer hooks): soft. They record `transcript_path` and session ids. Show Last Reply works without them (see Design), but they make it exact.
- **#38** (first prompt): builds the bracketed-paste helper. The basket reuses it. Hard prerequisite.
- **#39** (diff comments) and **#41** (screenshot): not shipped yet. They're built on the basket rather than refactored onto it, so the basket ships first or together with them.
- **#55** (hand off): shares the transcript reader.

### Trails considered (approaches)

#### Reading replies

- **A. Show Last Reply in a markdown preview (chosen).** Small, native, and it builds the transcript reader that #55 needs anyway.
- **B. A full conversation view.** Nicer for scrolling back, but much more parsing per provider, against formats that change often. A follow-up if needed.
- **C. A custom webview panel.** Dropped: VS Code's markdown preview already does the job.

#### Where the basket lives

- **1. One basket, with the target picked at send time (chosen).** It fits taking part of agent A's answer plus some code to agent B. Items from another worktree go in as quoted text.
- **2. A basket per session.** Fits #39's per-worktree comments, but gathering across agents means picking a session on every add.

#### Drafts

Writing a prompt while the agent works is folded into the basket: build it during the turn, send when idle. What's left is one check: do Claude and Codex already hold typed input during a turn? If they do, nothing more is needed. No separate issue.

### Design

#### Transcript reader (shared)

- One reader per transcript type, chosen by `provider.transcript.type`. Built-ins get `{ "type": "claude" }` and `{ "type": "codex" }`. Custom providers can name one of these when their CLI writes the same format.
- **It answers one question:** the latest reply for a session. That is the text written after the last human prompt, and the plan if the turn ended in plan mode. It returns markdown, or "unavailable" with a reason.
- **Finding the file, Claude:** the `transcript_path` recorded by #33 when present. Otherwise the derived path above.
- **Finding the reply, Codex:** the `last-assistant-message` from the latest turn-complete payload, which the notifier saves as a small side file next to the status file (size-capped, written only on turn complete). With #34, from its `Stop` payload or its transcript.
- **Claude's format, as seen:** JSONL. Human prompts are `user` entries with string content. Tool results are `user` entries with `tool_result` blocks. The reply is the `text` blocks of the `assistant` entries after the last human prompt, joined. A plan is the `ExitPlanMode` tool call's `plan` input.
- Reads are on demand and on turn end only, never polled. Big files are read from the end.

#### Show Last Reply

- **Where:** an inline action on session rows whose provider has a reader, and **Show Reply** on the "finished" notification next to Open.
- **What it opens:** a read-only virtual document (`corral-reply:` scheme), shown in VS Code's markdown preview. The title is `Reply · <branch> (<provider>) · <time>`.
- **Updates:** when the session's turn ends (idle after working), an open tab refreshes in place.
- **Selections:** a markdown preview's selection can't be read by an extension. **Open as Text** shows the same document as a read-only text editor, where a selection can go into the basket. **Add Reply to Basket** adds the whole reply.
- **No reader, or the read fails:** the action is hidden, or the tab says why ("no transcript found yet").

#### Context basket

- **Where:** a **Basket** node at the top of the Sessions view, shown only when it has items. It holds one item list per window and survives a reload (workspace state). It isn't shared between windows.
- **Items you can add:**
  - **Selection** (editor context menu, **Add to Basket**): file, line range and text.
  - **File** (Explorer and Changes context menu): the path.
  - **Diff comment** (#39): file, line, old or new side, and the comment. The basket is where comments are stored: writing a comment in Corral's diff adds the item, and the comment thread is just its view. Deleting either one deletes both, and sending clears both. #39's Send Comments to Session becomes "add this worktree's comments and open Send to…", and an unsent comment survives a refresh while its line is still in the diff, as #39 says.
  - **Screenshot** (#41's Attach Latest Screenshot): the source image. The copy happens at send time, into the target's readable location (wherever #41 settles its open question), because the target isn't known when the item is added. It goes in the prompt as that path, a third case next to references and quoted text.
  - **Reply** (whole or selection, from Show Last Reply): text, with its source session.
  - **Note** (**Add Note…**): free text.
- **Managing items:** each item has Remove; the node has Clear. Clicking an item opens its source.
- **Send to…** (Basket node):
  - A quick pick of live sessions, suggesting the one whose worktree most items came from.
  - **Items from the target's own worktree** go in as references (`src/auth.ts:40-58`, with the text for selections, so the agent doesn't depend on unsaved buffers).
  - **Items from other worktrees, or replies,** go in as quoted text with their source named (`From fix-session (codex):`), because the target can't see them.
  - **Layout:** notes first, then code items grouped by file and ordered by line, then everything else in the order added.
  - **How it's typed:** one bracketed paste into the agent's pane (`tmux load-buffer` + `paste-buffer -p`), with #38's helper. Enter is never pressed, so the user can edit before sending.
  - **If a provider mangles or submits a paste** (to verify): that provider falls back to writing the prompt to a file in the state dir and pasting one line, "Read <file> for context", without Enter. This is a per-provider switch, shared with #38's paste.
  - Sent items are cleared. If the paste fails, nothing is cleared.
  - A prompt over a size limit asks before pasting.
- **#39 and #41** keep their own entry points (comments in the diff, the screenshot command) but add to the basket instead of sending on their own. **Send Selection to Session** becomes Add to Basket followed by Send to…; a one-step shortcut is the builder's call.

### Follow-ups (one line each; designed only if needed)

- A full conversation view (approach B).
- Send a basket to several agents at once.
- Keep a basket item after sending ("pin").

### Rough terrain (edge cases)

- **The target is mid-turn:** Send to… warns that the agent is working, with Send Anyway and Cancel. Nothing is queued, so nothing is sent on a schedule. If the drafts check shows the CLIs hold input safely, the warning goes away. If it shows they drop or misroute it, Send Anyway goes away too.
- **The target is on a permission prompt:** a paste could answer the prompt. Send to… refuses while a session needs attention, and says why.
- **A long paste:** Claude collapses it into "[Pasted text]". That's fine, because the text is still sent (to verify).
- **A Claude session after `/clear`:** the session id changes, so the derived path points at the old conversation. #33's recorded path fixes this. Until then, the reply may be stale, and the tab shows the transcript's time.
- **Two windows:** each has its own basket. A send from one is visible in the other only through the terminal.
- **An item's file was deleted or changed:** a selection is sent with the text captured when it was added, and the reference notes "as of when added".

### Testing

- **Unit:** the Claude reader on captured transcript fixtures (plain reply, a reply with tool calls in between, a plan, an empty turn); the Codex payload reader; prompt layout and path-versus-quote rules; refusing to send while needs-attention.
- **Integration:** a paste into a pane on the private tmux socket arrives as one block, with no Enter.
- **Manual:** a reply tab refreshing after a turn; a cross-agent basket send.

### Left to the wrangler

- Whether file paths in a reply become clickable links in the preview.
- The size limit for a send, and the exact wording of the prompt header.
- Icons, ordering of item types in menus, and the one-step Send Selection shortcut.

### To verify

- [ ] Claude and Codex hold typed or pasted input during a turn, or not (the drafts check).
- [ ] Codex's `notify` payload carries `last-assistant-message`.
- [ ] Claude's transcript path encoding for paths with other special characters.
- [ ] Bracketed paste into Claude and Codex arrives as one prompt, without sending.

## Group 4: Keeping the tally (checkpoints, history)

Tracked in #63 (checkpoints) and #64 (history).

### Why saddle up

- **Checkpoints:** an agent can wreck a good state in one turn. Claude Code's own rewind skips files changed by shell commands and only knows its own session. Corral can keep save points for any agent, catch every change, and keep them across a kill and relaunch.
- **History:** tasks already outlive their sessions on disk (#52), but nothing shows them. A small list makes finished or abandoned work findable again.

Like the other groups, neither comes from felt pain. Both passed the "I'd use that" bar; history is low priority.

### Goals

- Automatic save points at the end of each agent turn, plus named ones, for any provider.
- Compare and restore, whole worktree or one file, without ever losing work or rewriting history.
- A short list of closed tasks, with a way back into each.

### Non-goals

- Moving the branch back, reverting commits, or any other history rewrite.
- Capturing or restoring ignored, excluded or oversized files.
- Syncing checkpoints anywhere (they're never pushed).
- A search or analytics view over history.

### Anti-goals

- A restore that loses work: every restore is itself undoable.
- Bloating `.git` with dependency folders or large files every turn.
- Quietly storing secrets: excluded by default, and every checkpoint says what it skipped.
- Checkpoints that need Corral's state dir to make sense: they live in git.

### Fences already built (constraints)

- **#53's snapshot helper** captures a worktree, untracked-but-not-ignored files included, under a hidden ref, without touching the worktree, index or branch. #53 leaves ref retention for checkpoints to decide.
- **Turn ends** are already detected: the refresher model (`src/services/refresher.ts`) carries each session's status, and `src/ui/attention.ts` already reacts to working → idle for notifications. Hookless providers reach idle through the silence fallback.
- **#52's task record** keeps tasks until deleted, with `closedAt` and `outcome` reserved for history, and leaves retention and delete to history.
- No background service: every window does its own work, so two windows on one repo both see each turn end.

### Who rides first (dependencies)

- **#53** (snapshot helper): hard, for checkpoints. It gains exclude pathspecs and a size limit for this group.
- **#52** (task record): hard, for history.
- **#62** (basket paste helper, from #38): soft. Used for "tell the agent files were restored".
- **#61** (Show Last Reply): soft. History offers it when the transcript still exists.

### Trails considered (approaches)

#### When checkpoints are taken

- **A. Automatically at every turn end.** Never forgotten, but the list fills with turn entries.
- **B. Only on Save Checkpoint.** Few, meaningful entries, but you think of saving right after the damage.
- **C. Both (chosen):** automatic per turn, pruned to a configurable count, plus named ones that are never pruned.

#### What Restore does when the agent committed after the checkpoint

- **1. Restore files only (chosen).** The branch keeps its commits, the restored files show as uncommitted changes on top. Nothing lost, nothing rewritten.
- **2. Also move the branch back.** A true "go back", but it rewrites the branch and can lose pushed or unreflogged work.

### Design

#### Settings

```jsonc
"corral.checkpoints.keep": 20,            // automatic checkpoints kept per worktree; 0 turns them off
"corral.checkpoints.maxFileSize": "10MB", // larger untracked files are skipped
"corral.checkpoints.exclude": [
  // secrets
  ".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "*.keystore",
  "id_rsa*", "id_ed25519*", ".netrc", ".npmrc", "credentials*.json",
  // heavy, rebuildable
  "node_modules/", ".venv/", "venv/", "__pycache__/", "target/",
  "dist/", "build/", ".next/", ".terraform/", "coverage/", "*.log"
],
"corral.history.keepDays": 30,            // tasks closed through Corral older than this are pruned
"corral.history.keepUnclosedDays": 7      // tasks never closed through Corral (killed outside it, crashes) are pruned sooner
```

User settings, not `.corral.json` keys (a per-repo exclude override is a follow-up). `exclude` uses `.gitignore` syntax and applies to **untracked files only**: tracked files are always captured, because git already has them. Setting the list replaces the defaults; the docs show the defaults so they can be extended. `.env.*` also skips an untracked `.env.example`, on purpose: a false skip costs little.

#### What a checkpoint holds

- **Captured:** tracked files as they are on disk, and untracked files that are neither gitignored, nor matched by `exclude`, nor larger than `maxFileSize`.
- **Skipped, and listed:** each checkpoint records what it skipped ("not captured: `.env`, `data.bin` (240 MB)"), so a gap is never silent.
- **Never touched:** ignored files. Restore doesn't roll back `node_modules`, build output or a gitignored `.env`.
- **The user's index:** untouched by taking or restoring.

#### Storage

- **Refs only:** `refs/corral/checkpoints/<worktree-key>/<timestamp>`, each a #53 snapshot commit with `HEAD` as its parent. `<worktree-key>` identifies the worktree (for example its directory name plus a short hash of its path); the exact form is the builder's.
- **The commit message carries** the label (empty for automatic ones), whether it's named, the time, the source session, and the skipped list. No Corral state file is needed, so checkpoints survive a lost state dir.
- **Never pushed** by a normal push (`refs/corral/*`). The docs say `git push --mirror` would push them, and that an untracked, non-ignored secret not on the exclude list ends up in local `.git` objects until pruned and garbage-collected.

#### Taking checkpoints

- **Automatic:** a window snapshots a session's worktree:
  - **after a turn:** status goes from working to idle, or from working to exited (an agent that quits or crashes may just have done damage). Needs-attention is mid-turn and doesn't count;
  - **at launch:** when Corral starts a session, so the first turn has a "before";
  - **before a turn,** where it can be seen: when a hook reports working on prompt submit (Claude today, Codex with #34), and just before Corral pastes a prompt itself (#38 first prompt, #62 basket). This also saves edits the human made between turns. Providers that only reach working through output get no "before" checkpoint; the previous "after" stands in;
  - **catch-up:** when a window first sees an idle session (after a reload, or a turn that ended with no window open), it takes one.

  The tree check below makes extra moments nearly free: most of them write nothing. Labels say which moment: `after turn`, `before turn`, `at launch`. Turned off with `keep: 0`.
- **Named:** **Save Checkpoint…** on a worktree or session row, asking for a label. Works with no session at all.
- **Skipped when nothing changed:** if the snapshot's tree matches the latest checkpoint's tree, no ref is written. That also stops two windows on one repo from making duplicates, since both compute the same tree. A rare race that writes two identical refs is harmless.
- **Pruning:** after writing an automatic checkpoint, the oldest automatic ones beyond `keep` are deleted. Named ones are never pruned.

#### What you see

```
▾ feat-login   ● claude idle
    ▸ Changes (7)
    ▾ Checkpoints
        ★ before auth refactor      13:05   [Compare] [Restore…]
          after turn · 14:32    3 files
          before turn · 14:10   1 file
```

- A **Checkpoints** node under each worktree with any, newest first. Named ones are marked ★. The tooltip lists what was skipped.
- The node reads refs on the git refresh, only for expanded worktrees.

#### Compare, Restore, Open

- **Compare:** the checkpoint against the files as they are now, file by file in the native diff editor, with **Restore This File** on each.
- **Restore…** (whole worktree):
  1. Refused while the worktree's agent is working, and while a merge or rebase is in progress.
  2. Takes a safety checkpoint of the current state first (named "before restore to <label/time>", so it isn't pruned away by the next turn).
  3. Makes the captured files match the checkpoint: changed and deleted files are written back, and untracked files created since are deleted. Excluded, oversized and ignored files are never deleted.
  4. Leaves `HEAD`, the branch and the index alone. If the agent committed since, the restored state shows as uncommitted changes on top of those commits.
  5. Offers **Tell the Agent**: pastes "Files in this worktree were restored to checkpoint <label/time>; re-read before editing." with the #62 paste helper, without Enter.
- **Open as New Worktree:** a detached throwaway worktree at the checkpoint, like #53's reviewer, with Remove as the cleanup default.

#### Cleanup

Removing a worktree through Corral deletes its checkpoint refs; the cleanup dialog says how many. Refs left behind by worktrees removed outside Corral are listed by a **Prune Checkpoints** command (worktree keys with no matching worktree) and deleted on confirm.

#### History

```
▸ History (12)
    feat: token refresh   feat-login · claude   closed 2d ago   branch exists
      [Open in New Session] [Show Last Reply] [Delete]
```

- **The list:** a collapsed **History** node at the bottom of the Sessions view: tasks (#52) of the repos open in the window that have no live session. Newest first.
- **Each row is derived from the task's session files,** with no new fields:
  - **title** and **providers** (all sessions');
  - **branch:** a bake-off's kept attempt; otherwise the most recent `implement` or `handoff` session's branch. Review sessions are detached and never count;
  - **closed:** the latest `closedAt`, or the latest session `createdAt` when none was closed through Corral;
  - **state:** `outcome` where one was written (bake-offs), otherwise whether the branch still exists (`branch exists` / `branch gone`). Nothing new writes `outcome` in this design.
- **Read only when expanded:** task folders are scanned when the node is expanded and on refresh while it stays expanded, never in the background.
- **Open in New Session:** for a bake-off with no kept attempt, first picks among the attempts' branches. Then, when the branch still exists, starts a session on it (its worktree, or a new worktree for the branch) that joins the task. When it's gone, says so and offers the task's prompt as a new task.
- **Show Last Reply** (#61): shown when the last session's transcript can still be read.
- **Delete:** removes the task folder (and its hand-off packages). Branches, worktrees and checkpoints are never touched.
- **Retention:** when a window starts, tasks closed through Corral whose latest `closedAt` is older than `keepDays` are deleted. Tasks never closed through Corral (no `closedAt`) are deleted when their latest session `createdAt` is older than `keepUnclosedDays`. Also deleted are task folders that have no session files and are older than a day (left by an interrupted launch). A task is never pruned while any of its sessions has a registry entry (the registry is global in the state dir) or a live tmux session tagged with its id (the tmux server is shared), so the check works for repos not open in the window.

### Follow-ups (one line each; designed only if needed)

- A per-repo `checkpoints.exclude` in `.corral.json`.
- Checkpoints on more moments than turn ends (before Restore is already one; maybe before a hand-off or a combine).
- Filtering or searching history.

### Rough terrain (edge cases)

- **A turn ends while the user is mid-commit or the index is locked:** the snapshot uses its own index and `GIT_OPTIONAL_LOCKS=0` (#45), so it doesn't fight the user's git. If it fails, it's skipped and logged once.
- **A worktree with thousands of untracked files:** the snapshot's cost is `git add -A` on a temporary index; the exclude list keeps the usual heavy folders out. If a snapshot takes longer than a few seconds, it's logged, and the docs suggest adding to `exclude`.
- **Restore This File for a file deleted since:** writes it back. For a file that didn't exist at the checkpoint: Compare shows it as added, and Restore This File deletes it.
- **Two windows restore at once:** the second sees the agent idle and the files already changed; its safety checkpoint captures the first restore's result, so nothing is lost.
- **A history entry whose repo is no longer open:** not shown; it's still pruned by retention from any window, using the global registry and tmux checks above.

### Testing

- **Unit:** pruning (named kept, oldest automatic dropped); exclude and size rules; skipped-list formatting; history sorting and retention.
- **Integration (real git):** an automatic checkpoint captures an untracked file and skips `.env` and an oversized file; Restore brings back changed, deleted and untracked files, deletes newer untracked files, keeps excluded ones, and leaves `HEAD`, branch and index untouched; Restore after a commit leaves the commit; identical trees write no new ref.
- **Manual:** a wrecked turn restored from the Checkpoints node; reopening a task from History.

### Left to the wrangler

- The exact `<worktree-key>` and ref naming, and the commit message format.
- How the size limit is enforced (for example listing untracked files with sizes before adding).
- Icons, and how many checkpoints the node shows before a "show older" item.

### To verify

- [ ] Exclude pathspecs (`:(exclude,glob)…`) with `git add -A` on a temporary index behave like `.gitignore` patterns for directories and nested files.
- [ ] Snapshot time on a large worktree, to see whether per-turn checkpoints need throttling.
