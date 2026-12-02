# 🗺️ Phase 2: the trail ahead

Date: 2026-12-02
Status: approved for backlog issues (not an implementation plan)

Where the herd heads next: the features planned after the current backlog, how they fit together, and why. Each feature is tracked as a GitHub issue in the `Phase 2` milestone. Commands, settings, paths and JSON are literal.

Phase 2 features are designed in groups, and each group is added here once it's approved. Group 1 (agents working together) was designed first because it introduces the **task record**, which later features (history, overlap warnings) build on.

## Group 1: Riding together (second opinion, hand off, bake-off)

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
- **#39** (diff comments): the review follow-up uses its comments and "Send Comments to Session".

### Trails considered (approaches)

#### Where the task record lives

- **A. More fields on the registry entry** (`task`, `from`, `group`). Smallest change. But a bake-off's title is copied into every entry, and everything is lost when the sessions are killed, so history would need new storage later, and a bake-off forgets the attempts you removed.
- **B. A task folder that sessions point to (chosen).** Tasks outlive sessions, so history becomes "list the tasks". The folder is a natural home for hand-off packages and review findings. Each file has exactly one writer, which fits the no-background-service, many-windows model.
- Ruled out: tmux tags alone, because they don't survive a reboot.

#### Where the reviewer looks

- **A. The same worktree, live.** No setup, and it sees uncommitted work. But the code can change under the reviewer, and a reviewer that "fixes" something edits the real branch.
- **B. A frozen snapshot in a throwaway worktree (chosen).** Stable, and reviewer edits are harmless. It costs a worktree and a setup run. The snapshot code is reused by checkpoints and try-merge later.

#### How review findings come back

- **A. Through the reviewer's terminal (chosen for the first version).** Useful as soon as #38 lands.
- **B. A findings file shown as diff comments (follow-up).** Depends on #39, and on agents writing a fixed format reliably.

### Design

#### Task record

```
<stateDir>/tasks/<taskId>/
  task.json          # written once, at creation
  <corralId>.json    # one per session in the task
```

`task.json`: `version`, `id`, `title`, `prompt` (the task text, may be empty), `repo`, `baseRef` (as chosen, e.g. `main`), `baseCommit` (the resolved SHA at creation), `kind` (`single` or `bakeoff`), `createdAt`.

`<corralId>.json`: `version`, `corralId`, `taskId`, `role` (`implement`, `review`, `handoff`, `attempt`), `from` (the source `corralId`, for review and hand-off), `snapshotRef` (review only), `provider`, `branch`, `worktree`, `createdAt`, `closedAt` (set when the session is killed through Corral), and `outcome` (reserved for history and the bake-off: `kept`, `discarded`).

- **Writers:** the window that launches a session writes its session file, and the task file if it's new. The window that kills the session through Corral writes `closedAt`. Two windows never write the same file under normal use.
- **Links:** the registry entry gains `taskId`, and the session gains a `@corral_task` tmux tag. Restore re-applies the tag.
- **Created by:** New Agent Session (#38) creates a task when it creates a new worktree, or when the user types a task description. Its title is the description's first line, or the branch name when the description is empty.
- **Joining an existing task (my call):** "New session here" on an existing worktree with no description typed joins the task of that worktree's most recent session (found through its session files), with role `implement`. Typing a description starts a new task. This keeps one piece of work as one task across a kill and relaunch, with no extra prompt step.
- **Sessions from before this feature,** with no `taskId`, get a task created on demand when one of these features needs it. Its title is the branch name, and it has no prompt.
- **Retention:** tasks are kept until deleted. History (idea 11) will own the retention rules and a delete action. Until then, a task folder with no live session and no registry entry is kept on disk but not shown anywhere.
- **Reading:** a missing or unreadable task file degrades to "no task", never to an error dialog. Unknown `version` values are ignored for writing and read as far as they parse.

#### Snapshot (shared helper)

Captures a worktree's current state, uncommitted and untracked-but-not-ignored files included, as a commit under a hidden ref, without touching the worktree, its index or its branch:

- **Ref name:** `refs/corral/snapshots/<id>`.
- **Mechanism:** the builder chooses. The likely route is a temporary index file (`GIT_INDEX_FILE`), `git add -A`, `write-tree` and `commit-tree` with `HEAD` as the parent, then `update-ref`. Any route must leave the user's index and working tree untouched, which a test asserts.
- **Not pushed by default:** a normal `git push` doesn't push `refs/corral/*`. The docs mention that `git push --mirror` would push it.
- **Ref removal:** a snapshot ref is deleted when the worktree created from it is removed through Corral. Later features (checkpoints) may keep refs for longer; this design doesn't decide that.

#### Second opinion (first version)

1. **Starting it:** "Get Second Opinion" on a managed session row or a worktree row asks for a provider, then for an optional review focus (free text, e.g. "security" or "check the migration"). The focus box is where review profiles would later plug in.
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

**Follow-up (separate issue, depends on #39):** the prompt also asks the reviewer to write findings to a file in a fixed format (file, line, severity, text). Corral shows them as comments on the source worktree's diff. The human deletes what they disagree with and sends the rest with "Send Comments to Session".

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
8. **What the node shows (my call):** live attempts only, built from the existing refresh data (sessions and registry entries carrying the task id). The tree doesn't scan task folders. When fewer than two attempts are left, the node goes away, and the remaining attempt shows as an ordinary row with "kept from bake-off: <title>" in its tooltip. Discarded attempts stay recorded on disk, so the anti-goal holds. Showing them is history's job (idea 11).
9. **Overlaps:** future overlap warnings (group 2) ignore overlaps between attempts of the same bake-off. The task record makes that possible.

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
- The findings file format for the review follow-up.
