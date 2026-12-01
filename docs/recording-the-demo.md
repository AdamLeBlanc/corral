# 🎬 Recording the demo

How to shoot the hero GIF and screenshots for the README. Overwrite the files in `docs/media/` and the README picks them up; no README edit needed.

## The files

| File | What | Notes |
| --- | --- | --- |
| `docs/media/demo.gif` | Hero GIF | ≈15 s, < 5 MB, ~12 fps. Replaces the placeholder. |
| `docs/media/sessions.png` | Sessions view with statuses | At least one working, one waiting, one idle. |
| `docs/media/worktrees.png` | Worktrees view with Changes | A worktree expanded, Changes list showing a few files. |
| `docs/media/new-session.png` | The new-session flow | The branch-name quick pick, mid-flow. |

Once the screenshots exist, swap the `<!-- Screenshot: ... -->` comments in the README's "lay of the land" section for `<img>` tags.

## 🎯 Shot list for the hero GIF (≈15 s)

1. Click **+** in the Sessions view.
2. Name a branch (type it, press Enter).
3. The agent starts in its terminal and gets to work.
4. Switch away (another file or terminal).
5. The bell rings: bell icon, view badge, status-bar count.
6. Press `Ctrl+Alt+N`: it jumps straight back to the waiting session.

Give the agent a small, fast task so it finishes (or asks a question) within a few seconds.

## 🧰 Tools

- **WSL / Windows:** [ScreenToGif](https://www.screentogif.com/) (records, trims and exports GIFs in one place).
- **Linux:** Peek or Kooha.
- **macOS:** Kap.

## 🪟 Setup

- **Window size:** 1280×800.
- **Theme:** a popular dark theme (Default Dark Modern works). Keep it consistent across the GIF and screenshots.
- **Font size:** bump the editor and terminal font (`editor.fontSize` and `terminal.integrated.fontSize` around 16) so text is readable when scaled down.
- **Clean up the clutter:** close unrelated panels, hide the minimap, close extra editor tabs.
- **A clean demo repo:** a small throwaway repo with a couple of files and a clear branch name (for example `add-greeting`). No real project code.
- **Hide personal paths:** no home directory with your username, hostnames or email in the window title, prompt, terminal or file paths. Use a neutral prompt (`PS1='$ '`) and a path like `/tmp/demo`.

## 📦 Export

- GIF under **5 MB**, around **12 fps**.
- Trim dead time at the start and end; speed up any waiting in the middle.
- Screenshots as PNG, same window size and theme.
- Save with the exact file names above, overwriting the placeholder.
