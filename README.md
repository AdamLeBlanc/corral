<p align="center">
  <!-- PNG because vsce rejects SVG images in the README; the source is resources/logo.svg. -->
  <a href="resources/logo.svg"><img src="resources/icon.png" alt="Corral logo: a cowboy hat on a terminal prompt" width="128" height="128"></a>
</p>

<h1 align="center">CORRAL</h1>

<p align="center">
  <b>Round up your coding agents.</b><br>
  Claude Code, Codex and friends, each ridin' in its own tmux session and git worktree.
</p>

<p align="center">
  <!-- Store badges: put these back when the publisher exists (see docs/releasing.md).
  <a href="https://marketplace.visualstudio.com/items?itemName=your-publisher-id.corral"><img src="https://img.shields.io/visual-studio-marketplace/v/your-publisher-id.corral?label=Marketplace" alt="VS Code Marketplace version"></a>
  <a href="https://open-vsx.org/extension/your-publisher-id/corral"><img src="https://img.shields.io/open-vsx/v/your-publisher-id/corral?label=Open%20VSX" alt="Open VSX version"></a>
  -->
  <a href="https://github.com/AdamLeBlanc/corral/actions/workflows/ci.yml"><img src="https://github.com/AdamLeBlanc/corral/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<!-- Hero GIF: replace docs/media/demo.gif with the real recording (see docs/recording-the-demo.md). -->
<p align="center">
  <img src="docs/media/demo.gif" alt="Corral demo: start an agent, it works, the bell rings when it's waiting on you" width="800">
</p>

## 🤠 Why saddle up?

- **Your agents keep ridin' after you close VS Code.** They live in tmux, and a reboot is one click from restored.
- **Every agent gets its own pasture.** One git worktree each, so nobody tramples anybody's files.
- **A bell rings when one's waitin' on you.** Badge, status bar, notification, and `Ctrl+Alt+N` jumps right there.
- **Any agent CLI is welcome.** Claude Code and Codex come built in; add your own in settings.

## 🐎 Saddle up

Pick your trail. Two work today:

| Where | How |
| --- | --- |
| **Nightly build** (`.vsix`) | Download the `.vsix` from the rolling [`nightly` GitHub release](https://github.com/AdamLeBlanc/corral/releases/tag/nightly), then run `code --install-extension <file>.vsix`. Nightlies never go to the stores. |
| **From source** | Clone it and build it yourself: see [Build it yourself](#-build-it-yourself). |

**Comin' soon: the stores.** Corral isn't on the VS Code Marketplace or Open VSX yet, and there's no tagged release on GitHub Releases yet. Once the first release ships, these trails open up:

| Where | How |
| --- | --- |
| **VS Code Marketplace** (not live yet) | Search **Corral** in the Extensions view, or visit the Marketplace page. |
| **Open VSX** (Cursor, VSCodium, Windsurf…, not live yet) | Search **Corral** in your editor's Extensions view, or visit the Open VSX page. |
| **By hand** (`.vsix`, not live yet) | Download `corral-x.y.z.vsix` from [GitHub Releases](https://github.com/AdamLeBlanc/corral/releases), then run `code --install-extension corral-x.y.z.vsix`. |

The first versions will be pre-releases. Once Corral is in the stores:

- In your editor's Extensions view, open Corral and click **Install Pre-Release**.
- Already installed? Open Corral in the Extensions view and click **Switch to Pre-Release Version**.

## 🧰 What you need

- **tmux 3.2 or newer**
- **git**
- **Linux, WSL or a remote.** Corral is a workspace extension, so with Remote - SSH, WSL or a dev container it runs on the **remote** side. Install tmux, git and your agent CLIs there.
- **An agent CLI** on the `PATH`: `claude`, `codex`, or [your own](docs/configuration.md#adding-a-provider).
- **GitHub CLI (`gh`), optional:** installed and signed in (`gh auth login`). Needed only to [review pull requests](#-size-up-a-pull-request).

## 🪢 Rope your first agent

1. Install `tmux` (3.2+) and `claude` or `codex`.
2. Click the 🤠 hat in the activity bar, then **+** (New Agent Session…).
3. Name a branch. Corral makes the worktree and your agent starts in its own terminal. Yeehaw.

When it needs you, the bell rings. Press `Ctrl+Alt+N` (`Cmd+Alt+N` on macOS) to jump to the longest-waiting session.

Sessions are named after the last part of the branch (`feat/login` rides as `login`). Rename one any time with **Rename Session**.

## 🔎 Size up a pull request

A new rider wants to join the outfit? Look their work over before you let them in.

> Requires the [GitHub CLI](https://cli.github.com/) (`gh`), installed and signed in with `gh auth login`. Without it, pull requests simply don't show up in the picker.

1. Click **+** (New Agent Session…). Open pull requests, forks included, are listed after your worktrees as `#51 <title> (PR)`, with the author and whether it comes from a fork. Worktrees and branches that belong to a PR are marked `(PR)` too.
2. Pick one. Corral makes a worktree and runs `gh pr checkout` in it, so the branch is set up the same way `gh` always does it. Your agent starts there in a session named after the branch.
3. The worktree's base is the branch the PR targets, so its **Changes** list shows exactly what the PR changes.

What you get depends on where the PR's branch lives:

- **Your own repo:** the PR's real branch (`feat/login`, tracking `origin/feat/login`). Work it like any branch: `git pull` brings in your teammates' commits, and `git push` updates the PR.
- **A fork:** the contributor's branch, fetched from the PR. `git pull` brings in their new commits. Leave your review on GitHub and let them push the fixes. If the PR allows maintainer edits, `gh` points `git push` at their fork.

When you remove a fork PR's worktree, Corral asks GitHub where the PR's head is and warns only about the commits made here. If it can't compare them (GitHub is unreachable, or the contributor pushed since you checked out), it counts every commit not on the base branch and warns that any made here will be lost.

## 🗺️ The lay of the land

<!-- Screenshot: docs/media/sessions.png (see docs/recording-the-demo.md) -->
- **Sessions view**: tmux sessions, windows and panes, with agent status, pinning, adoption of hand-made sessions, and split/zoom/rename/kill controls.

<!-- Screenshot: docs/media/worktrees.png -->
- **Worktrees view**: every worktree of the open repositories, with a Changes list (diff against the merge-base with the base branch, or uncommitted only) and a Files list.

<!-- Screenshot: docs/media/new-session.png -->
- **New agent session**: creates the worktree, copies/links files and runs your setup command, optionally picks GPUs, and starts the agent in an editor terminal attached to tmux.

- **Attention**: bell icon, view badge, status-bar item and notification when an agent needs you.
- **Cleanup and recovery**: killing a session can also remove its worktree and branch (after checking for uncommitted and unpushed work). After a reboot or `tmux kill-server`, restore sessions in the same worktrees with their previous conversation.

## 🔨 Build it yourself

You need Node 22+ (the repo has an `.nvmrc`).

```sh
git clone https://github.com/AdamLeBlanc/corral.git
cd corral
nvm use                   # or any Node 22+
npm install
npm run build
```

- **Take it for a ride:** open the folder in VS Code and press **F5**. It builds and starts an Extension Development Host with Corral loaded.
- **Or install your own build:**

  ```sh
  npm run package                           # builds corral-<version>.vsix
  code --install-extension corral-0.1.0.vsix
  ```

- **Run the tests:**

  ```sh
  npm run typecheck
  npm test                  # unit tests
  npm run test:integration  # tmux integration tests (private tmux socket)
  ```

## 📜 More trail maps

- [Configuration](docs/configuration.md): every setting, worktree setup (`.corral.json`), tmux options, custom prefix, adding a provider.
- [How it works](docs/how-it-works.md): hooks and status, the notifier, the state directory, tmux tags, known limitations.
- [Contributing](CONTRIBUTING.md): dev setup, tests, commit style.
- [Releasing](docs/releasing.md): how versions reach the stores.
- [Changelog](CHANGELOG.md)
- [License](LICENSE): MIT.
