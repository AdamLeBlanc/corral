# Releasing

How Corral gets from a commit to the VS Code Marketplace and Open VSX. The short version: **a tag push only makes a draft. Nothing reaches a store until you publish that draft by hand in the GitHub UI.**

## The four trails

| Tier | How it starts | What you get | On the stores? |
| --- | --- | --- | --- |
| Dev build | Run the **CI** workflow by hand on any branch (`gh workflow run ci.yml --ref <branch>`) | A `corral-vsix` workflow artifact | No |
| Nightly | Daily at 07:00 UTC, or `gh workflow run nightly.yml` | The rolling `nightly` GitHub pre-release, replaced each time | Never |
| Pre-release | Push a tag `vX.Y.Z` with an **odd** minor (e.g. `v0.1.0`) | A draft GitHub release marked pre-release, with the `.vsix` | Only once you publish the draft |
| Stable | Push a tag `vX.Y.Z` with an **even** minor (e.g. `v0.2.0`) | A draft GitHub release, with the `.vsix` | Only once you publish the draft |

The workflows live in `.github/workflows/`: `ci.yml`, `nightly.yml`, `release.yml` and `publish.yml`.

- The nightly skips itself when `main` hasn't moved since the last nightly (unless you run it by hand). Its `.vsix` is named `corral-<version>-nightly.<YYYYMMDD>.<sha7>.vsix`, and its release notes give the commit and date.
- `release.yml` fails if the tag isn't exactly `v` plus the `package.json` version. It runs the full test suite, packages (with `--pre-release` for odd minors) and creates the draft with the matching `CHANGELOG.md` section as its notes.
- `publish.yml` runs when a release is published. It ignores `nightly`, re-checks that the release's pre-release box agrees with the version, then publishes to the Marketplace and Open VSX as two separate jobs, so one store failing doesn't stop the other.

## The brand: odd and even

Versions are plain `major.minor.patch`. No `-beta` suffixes; the stores don't take them.

- **Odd minor = pre-release** (`0.1.x`, `0.3.x`, `1.5.x`). Users get it only after choosing **Switch to Pre-Release Version**.
- **Even minor = stable** (`0.2.x`, `1.0.x`, `1.4.x`). Everyone gets it.

The Marketplace always offers the highest version number, so a stable release must have a higher version than any pre-release before it. That's why the channel lives in the minor number.

`node scripts/release/cli.mjs channel 0.1.0` prints the channel for a version.

## One-time setup

Do this once before the first real release. Until it's done, `publish.yml` refuses to run and points back here.

### 1. Marketplace publisher and token

1. Create a publisher at <https://marketplace.visualstudio.com/manage> (sign in with a Microsoft account). Note its ID.
2. In Azure DevOps (<https://dev.azure.com>), open **User settings → Personal access tokens** and create a token with:
   - **Organization:** All accessible organizations
   - **Scopes:** Custom defined → **Marketplace → Manage**
3. Check it works: `npx vsce login <publisher>` and paste the token.

### 2. Open VSX account and namespace

1. Create an Eclipse account at <https://accounts.eclipse.org> and sign in to <https://open-vsx.org> with GitHub, linking the Eclipse account in your profile.
2. Sign the **Publisher Agreement** from your Open VSX profile page.
3. Create an access token on the **Access Tokens** page of your Open VSX profile.
4. Create the namespace (same ID as the Marketplace publisher):

   ```sh
   npx ovsx create-namespace <publisher> -p <open-vsx-token>
   ```

### 3. Repo secrets

```sh
gh secret set VSCE_PAT   # paste the Azure DevOps token
gh secret set OVSX_PAT   # paste the Open VSX token
```

If a secret is missing, that store's job fails with `Missing secret VSCE_PAT` (or `OVSX_PAT`) and the other store still publishes.

### 4. Replace the placeholder publisher

`package.json` ships with `"publisher": "your-publisher-id"`. Replace it with your publisher ID (lowercase letters, digits and dashes), and replace every other `your-publisher-id` in the same commit, such as the `README.md` badges and Marketplace/Open VSX links. List them all with:

```sh
git grep -n your-publisher-id
```

Leave these alone: `scripts/release/release.mjs` and `test/unit/release/` hold the placeholder on purpose (publishing is refused while it's still in `package.json`), and this doc only mentions it. Then run `npm test` to check nothing else depended on the old value.

In the same commit, switch the README's store routes back to live: uncomment the Marketplace and Open VSX badges at the top of `README.md` (they sit in an HTML comment until the publisher exists), and in **Saddle up** move the store trails out of "Comin' soon", drop the "not live yet" notes, and link the Marketplace and Open VSX pages again (`https://marketplace.visualstudio.com/items?itemName=<publisher>.corral` and `https://open-vsx.org/extension/<publisher>/corral`). After the first release is published, drop the "no tagged release yet" note too.

## Cutting a release

You can also ask Claude to use the `release` skill, which walks through these steps.

### A pre-release (odd minor)

1. Set the version, e.g. `0.1.0` or `0.1.1`: `npm version 0.1.1 --no-git-tag-version`.
2. In `CHANGELOG.md`, make sure there's a `## 0.1.1` heading (a trailing note like `(unreleased)` is fine) with the changes under it. That section becomes the release notes.
3. Commit, push to `main`, and wait for CI to go green.
4. Tag and push:

   ```sh
   git tag v0.1.1
   git push origin v0.1.1
   ```

5. `release.yml` creates a **draft** release marked pre-release. Check the notes and the attached `.vsix` (install it with `code --install-extension corral-0.1.1.vsix` if you like).
6. Publish the draft on GitHub (**Releases → Edit → Publish release**). Leave **Set as a pre-release** ticked. `publish.yml` then pushes it to both stores.

### A stable release (even minor)

Same steps with an even minor, e.g. `0.2.0`:

```sh
npm version 0.2.0 --no-git-tag-version
# update CHANGELOG.md, commit, push, wait for CI
git tag v0.2.0
git push origin v0.2.0
```

The draft is a normal release. When you publish it, leave **Set as a pre-release** unticked. If the box disagrees with the version, `publish.yml` stops before touching either store.

## Trying it without a tag

Run the release workflow by hand as a dry run. It runs the tests, packages the `.vsix` for the current `package.json` version and uploads it as a workflow artifact. It never creates a release or a tag. It fails early if `CHANGELOG.md` has no `## X.Y.Z` section for the current version, just as a tag push would:

```sh
gh workflow run release.yml -f dry_run=true
gh run watch
```

## Abandoning a draft

Changed your mind before publishing? Delete the draft and the tag, fix things, and tag again:

```sh
gh release delete vX.Y.Z --yes && git push --delete origin vX.Y.Z
git tag -d vX.Y.Z
```

Once a version is on a store it can't be reused. Bump the patch and release again.
