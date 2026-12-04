# Corral

A VS Code extension that herds coding agents (Claude Code, Codex, any CLI provider). Each agent runs in its
own tmux session, usually in its own git worktree. Two tree views (Sessions, Worktrees) show status and
changes, and Corral notifies you when an agent waits on you. Design: `docs/design.md`, internals: `docs/how-it-works.md`.

## Map of `src/`
- `extension.ts`: activate/deactivate; wires services, views and commands. `settings.ts`: typed `corral.*` settings.
- `commands/`: command handlers (new session, cleanup, restore, tmux controls, worktree commands) plus pure models.
- `config/`: built-in providers and launch argv (`providers.ts`), `.corral.json` repo config, Codex `notify` chaining.
- `env/`: GPU detection (`nvidia-smi`) for the GPU picker.
- `git/`: git runner (argv, no shell), worktree listing, changed files against the merge-base.
- `model/`: pure app model: status and fallback tracking, attention, relatedness, the tree-node builders.
- `services/`: shared `Services`, data gathering, the refresh loop, the session launcher.
- `state/`: state dir paths, registry and status JSON (atomic writes), notifier install.
- `terminals/`: VS Code terminals attached to tmux sessions, adoption after reload, `-view-N` names.
- `tmux/`: tmux client, format strings (U+001F field separator), default options.
- `ui/`: attention UI (notifications, status bar, Ctrl+Alt+N).
- `views/`: Sessions and Worktrees tree providers, the `corral-base` diff content provider.
- `worktree/`: per-repo worktree setup (copy, symlink, commands).

## Commands
Node 22 is required: run `nvm use` (`.nvmrc`). vitest fails on Node 18, which may be the default `node`.
- `npm run build`: esbuild bundle to `dist/`. `npm run typecheck`: `tsc --noEmit`.
- `npm test`: unit tests (`test/unit`). `npm run test:integration`: real git and tmux (`test/integration`).
- `npm run package`: build the `.vsix`. F5 ("Run Extension"): Extension Development Host with Corral loaded.

## Invariants
- Integration tests use a private tmux socket (`test/helpers/tmux.ts`) and must never touch the user's tmux server.
- The tmux client always passes `-u`. On tmux 3.6a under a non-UTF-8 locale (`LANG=C`), without `-u` tmux
  prints the U+001F separator (and TAB) as `_`, and parsing breaks. CI still sets `LANG=C.UTF-8`;
  `test/integration/tmux/snapshot.test.ts` covers `LANG=C`.
- Never edit the user's `~/.tmux.conf` or global Claude/Codex config. Agent hooks are injected per launch
  (`--settings`, `-c notify=...`).
- `package.json` `contributes` and the code must agree: command IDs, `when` clauses, context keys, setting
  defaults. `test/unit/naming.test.ts` and `test/unit/packageJson.test.ts` check some of this.
- No old names anywhere: the list is in `test/helpers/oldNames.ts`.
- Fallback `waitingPatterns`/`workingPatterns` come from real screens in `test/unit/fixtures/`. Recapture,
  don't guess (skill: `recapture-agent-patterns`).
- Never edit `dist/`, `*.vsix` or `node_modules/` by hand; rebuild instead.

## Releases
- Odd minor = pre-release (0.1.x), even minor = stable (0.2.x). `node scripts/release/cli.mjs channel <version>`.
- A tag push only creates a **draft** release. Publishing the draft in the GitHub UI is what ships to the stores.
- The placeholder publisher `your-publisher-id` blocks publishing until it is replaced.
- Never tag, push a tag, publish a release, or run `vsce publish`/`ovsx publish` without asking the author.
- Full flow: `docs/releasing.md`; skill: `release`.

## Commits
- Conventional: `feat:`, `fix:`, `docs:`, `ci:`, `chore:`, `refactor:`.
- Never add `Claude-Session:` trailers.
- Commit only as the configured repo identity (`git config user.name`/`user.email`); never set another.

## Docs voice
- README and `docs/` headings and prose are western-themed; commands, settings, paths and JSON stay literal.
- `test/unit/docs.test.ts` checks relative links, old names, and that no email addresses appear.

## Hooks (`.claude/settings.json`, scripts in `.claude/hooks/`)
- PreToolUse Edit|Write: `block-generated.mjs` refuses edits to `dist/`, `*.vsix`, `node_modules/`.
- PostToolUse Edit|Write: `typecheck-on-edit.mjs` runs `npm run typecheck` after a `*.ts` edit; errors come back to you.
- Stop: `test-on-stop.mjs` runs `npm test` when `src/` or `test/` has uncommitted changes and blocks stopping on
  failure (once: `stop_hook_active` lets the next stop through).
- The typecheck and test hooks skip with a one-line note when the `node` on PATH is older than 22, or when `npm` can't be started.

## Skills (`.claude/skills/`)
- `release`: pick the next valid version, update `package.json` and the CHANGELOG, commit, ask before tagging.
- `recapture-agent-patterns`: recapture `claude`/`codex` screens into fixtures and fix the fallback patterns.
- `add-provider`: add a built-in or documented provider with patterns, fixture tests and docs.
- `manual-test`: walk `docs/manual-test.md` with the author and keep a dated checklist in the conversation.
