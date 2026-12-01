---
name: manual-test
description: Use when the author wants to run the manual tests, do a manual QA pass, smoke-test Corral before a release, or check behavior that the unit and integration tests can't cover (terminals, notifications, real agents).
---

# Manual test walkthrough

The script is `docs/manual-test.md`. You walk it with the author, who runs the steps in VS Code; you keep the
score. Record results in the conversation only, never in a file.

1. Read `docs/manual-test.md` and list its sections back to the author. Ask which to run (default: all) and how
   the build is installed (F5 Extension Development Host, or the `.vsix` from `npm run package`).
2. Check the setup: Node 22 (`nvm use`), `npm run build` done, tmux available, and for the provider section,
   authenticated `claude` and `codex` CLIs.
3. Start a checklist in the conversation headed `Manual test, YYYY-MM-DD` (today's date) with the Corral
   version from `package.json`, the git commit (`git rev-parse --short HEAD`) and the tmux version.
4. For each section in order: give the author its steps, a few at a time; ask what they saw; mark each item
   pass, fail or skipped, with a short note for anything other than pass.
5. On a failure, gather what's needed to reproduce (screenshot, `tmux ls`, the Corral output channel) and add
   it to the note. Don't start fixing mid-walkthrough unless the author asks.
6. At the end, repost the full checklist with a summary line (passed / failed / skipped) and a list of failures.
7. Offer next steps: a fix for each failure, or the `recapture-agent-patterns` skill if the provider fallback
   section failed.
