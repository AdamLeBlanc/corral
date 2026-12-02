# 🤝 Contributing to Corral

Pull up a stool, partner. Here's how to get Corral running from source and send a change.

## 🛠️ Dev setup

You need Node 22+ (vitest won't run on older Node), plus tmux 3.2+ and git for the integration tests.

```sh
git clone https://github.com/AdamLeBlanc/corral.git
cd corral
nvm use                   # reads .nvmrc; or any Node 22+
npm install
npm run build
```

## 🐎 Running the extension

- Open the repo in VS Code and press **F5** ("Run Extension" in `.vscode/launch.json`).
- It runs `npm: build` first, then opens an **Extension Development Host** with Corral loaded.
- After a code change, run `npm run build` (or press F5 again) and reload the host window.
- To try a packaged build: `npm run package` makes `corral-<version>.vsix`, then `code --install-extension corral-<version>.vsix`.

## 🧪 Tests

```sh
npm run typecheck         # tsc --noEmit
npm test                  # unit tests (vitest)
npm run test:integration  # tmux integration tests
```

- **Unit tests** live in `test/unit/` and cover the pure logic.
- **Integration tests** live in `test/integration/` and run against a real tmux server on a private socket, so they never touch your own sessions.
- **Integration tests** talk to a private tmux socket (`test/helpers/tmux.ts`) and never touch your own server. Corral's tmux client always passes `-u` and uses a TAB format separator, so a non-UTF-8 locale (for example `LANG=C`) no longer breaks parsing.
- **The manual test pass** is [docs/manual-test.md](docs/manual-test.md). Run the relevant parts when you change anything in the UI.

## ✍️ Commit style

Conventional commits, as in the existing history:

- `feat: ...` for new behaviour
- `fix: ...` for bug fixes
- `docs: ...` for docs only
- `refactor: ...`, `test: ...`, `chore: ...` as fits

Keep the subject short and in the imperative.

## 📬 Pull requests

- Open an issue first for anything big, so we can talk it over.
- Fill in the PR template checklist: tests, typecheck, and the manual pass if you touched the UI.
- Docs voice: western headings and prose are welcome, but every command, setting name, path and JSON snippet stays literal and correct.

## 🤖 Working with Claude

Using Claude Code on this repo? Start with [CLAUDE.md](CLAUDE.md).

## 📚 More reading

- [How it works](docs/how-it-works.md) and the original [design](docs/design.md)
- [Configuration](docs/configuration.md)
- [Releasing](docs/releasing.md)
