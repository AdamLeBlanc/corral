import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { runGit } from './exec';

export interface Worktree {
  path: string;
  head: string;
  branch: string | null;
  isMain: boolean;
  prunable: boolean;
}

/** The main worktree root containing path, or null if path isn't in a git repo. */
export async function repoRootOf(path: string): Promise<string | null> {
  try {
    const common = (await runGit(path, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
    return common ? dirname(common) : null;
  } catch {
    return null;
  }
}

export async function listWorktrees(repo: string): Promise<Worktree[]> {
  const out = await runGit(repo, ['worktree', 'list', '--porcelain']);
  const result: Worktree[] = [];
  for (const block of out.split(/\n\n+/)) {
    if (!block.trim()) continue;
    const wt: Worktree = { path: '', head: '', branch: null, isMain: result.length === 0, prunable: false };
    for (const line of block.split('\n')) {
      if (line.startsWith('worktree ')) wt.path = line.slice('worktree '.length);
      else if (line.startsWith('HEAD ')) wt.head = line.slice('HEAD '.length);
      else if (line.startsWith('branch ')) wt.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
      else if (line === 'prunable' || line.startsWith('prunable ')) wt.prunable = true;
    }
    if (wt.path) result.push(wt);
  }
  return result;
}

export function branchDirName(branch: string): string {
  return branch.replace(/\//g, '-');
}

export function defaultWorktreePath(repo: string, branch: string, root?: string): string {
  const name = basename(repo);
  const dir = branchDirName(branch);
  return root ? join(root, name, dir) : join(dirname(repo), `${name}.worktrees`, dir);
}

export async function addWorktree(
  repo: string,
  o: { path: string; branch: string; base?: string; track?: string; existingBranch: boolean; detach?: boolean },
): Promise<void> {
  const start = o.base;
  const args = o.detach
    ? ['worktree', 'add', '--detach', o.path, ...(start ? [start] : [])]
    : o.existingBranch
      ? ['worktree', 'add', o.path, o.branch]
      : o.track
        ? ['worktree', 'add', '--track', '-b', o.branch, o.path, o.track]
        : ['worktree', 'add', '-b', o.branch, o.path, ...(start ? [start] : [])];
  await runGit(repo, args);
}

export async function removeWorktree(repo: string, path: string, o: { force: boolean }): Promise<void> {
  if (existsSync(path)) await runGit(repo, ['worktree', 'remove', ...(o.force ? ['--force'] : []), path]);
  else await runGit(repo, ['worktree', 'prune']);
}

/** Force-deletes a branch. Callers warn about unpushed commits first (see branchSafety). */
export async function deleteBranch(repo: string, branch: string): Promise<void> {
  await runGit(repo, ['branch', '-D', branch]);
}

async function configValue(repo: string, key: string): Promise<string | null> {
  return (await runGit(repo, ['config', key]).catch(() => '')).trim() || null;
}

export async function refExists(repo: string, ref: string): Promise<boolean> {
  try {
    await runGit(repo, ['rev-parse', '--verify', '--quiet', ref]);
    return true;
  } catch {
    return false;
  }
}

/** Diff base: origin/HEAD target, else main, else master, else the main worktree's HEAD. */
export async function defaultBranch(repo: string): Promise<string> {
  try {
    const ref = (await runGit(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim();
    if (ref) return ref;
  } catch {
    // no origin/HEAD
  }
  for (const name of ['main', 'master']) {
    if (await refExists(repo, `refs/heads/${name}`)) return name;
  }
  const main = (await listWorktrees(repo))[0];
  return main?.branch ?? main?.head ?? 'HEAD';
}

/**
 * The checked-out branch, or null when HEAD is detached. Not `--short`: with a tag of the same name, git shortens
 * the branch to `heads/<b>`.
 */
export async function currentBranch(path: string): Promise<string | null> {
  try {
    const ref = (await runGit(path, ['symbolic-ref', '-q', 'HEAD'])).trim();
    return ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null;
  } catch {
    return null;
  }
}

/** Local branch names. `lstrip=2`, not `short`, which turns a branch shadowed by a tag into `heads/<b>`. */
export async function listBranches(repo: string): Promise<string[]> {
  const out = await runGit(repo, ['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads']);
  return out.split('\n').filter(Boolean);
}

/** A branch's `branch.<b>.remote` (a remote name or, for some fork PRs, a URL) and `branch.<b>.merge`. */
export interface BranchUpstream {
  remote: string | null;
  merge: string | null;
}

/**
 * Upstream config for every branch that has any. Read from config, not tracking refs: a fork PR checked out by gh
 * pulls from a URL or from refs/pull/<n>/head, and neither has one.
 */
export async function branchUpstreams(repo: string): Promise<Map<string, BranchUpstream>> {
  // Exits 1 when no key matches.
  const out = await runGit(repo, ['config', '--get-regexp', '^branch\\..+\\.(remote|merge)$']).catch(() => '');
  const result = new Map<string, BranchUpstream>();
  for (const line of out.split('\n')) {
    const m = /^branch\.(.+)\.(remote|merge) (.*)$/.exec(line);
    if (!m) continue;
    const [, branch, key, value] = m;
    const entry = result.get(branch) ?? { remote: null, merge: null };
    entry[key as 'remote' | 'merge'] = value;
    result.set(branch, entry);
  }
  return result;
}

export interface UnpushedCount {
  unpushed: number;
  /**
   * Set for a fork PR's branch as `gh pr checkout` sets it up (upstream is the fork's URL or `refs/pull/<n>/head`)
   * when the PR head on GitHub couldn't be read or isn't in the repo. No local ref tracks either, so `unpushed` then
   * counts the commits not on this base: the contributor's, and any made here.
   */
  notOnBase?: string;
}

/**
 * The branch's upstream tracking ref when it exists, else the base. Read with for-each-ref because
 * `refs/heads/<b>@{upstream}` doesn't resolve and a short `<b>@{upstream}` could pick a tag of the same name.
 */
async function compareTarget(cwd: string, branch: string, base: string): Promise<{ against: string; notOnBase?: string }> {
  const out = await runGit(cwd, ['for-each-ref', '--format=%(refname)%00%(upstream)', `refs/heads/${branch}`]);
  const upstream = out.split('\n').map((l) => l.split('\0')).find(([ref]) => ref === `refs/heads/${branch}`)?.[1];
  if (upstream && (await refExists(cwd, upstream))) return { against: upstream };
  // gh sets up a fork PR one of two ways, neither with a tracking ref: pull from the fork's URL (maintainers may
  // edit), or from the base remote's refs/pull/<n>/head. A removed remote's name is neither, so it isn't a fork.
  const remote = await configValue(cwd, `branch.${branch}.remote`);
  const merge = await configValue(cwd, `branch.${branch}.merge`);
  const isUrl = remote !== null && /[:/]/.test(remote) && !(await runGit(cwd, ['remote'])).split('\n').includes(remote);
  const isPullRef = merge !== null && /^refs\/pull\/\d+\/head$/.test(merge);
  if (!isUrl && !isPullRef) return { against: base };
  // Ask the fork (or the base repo's refs/pull) where the PR head is now. If we have that commit, count only what
  // GitHub lacks, the commits made here. Otherwise the count stays against the base and the warning says so.
  const head = remote && merge ? await remoteHead(cwd, remote, merge) : null;
  if (head && (await refExists(cwd, `${head}^{commit}`))) return { against: head };
  return { against: base, notOnBase: base };
}

/**
 * The commit a remote ref points at, read with ls-remote (nothing in the repo is written), or null when the remote
 * can't be reached in time. Never prompts: this runs before a modal dialog.
 */
async function remoteHead(cwd: string, remote: string, ref: string, timeoutMs = 5000): Promise<string | null> {
  try {
    const out = await runGit(cwd, ['ls-remote', '--', remote, ref], {
      timeoutMs,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    const line = out.split('\n').map((l) => l.split('\t')).find(([, name]) => name === ref);
    return line && /^[0-9a-f]{40,64}$/.test(line[0]) ? line[0] : null;
  } catch {
    return null;
  }
}

/**
 * Commits on a branch that its upstream (or, without one, the base) does not have. Works from the
 * branch ref, so it still answers after the worktree directory is gone. Errors propagate.
 */
export async function branchSafety(repo: string, branch: string, base: string): Promise<UnpushedCount> {
  const { against, notOnBase } = await compareTarget(repo, branch, base);
  const unpushed = Number((await runGit(repo, ['rev-list', '--count', `${against}..refs/heads/${branch}`])).trim());
  return notOnBase ? { unpushed, notOnBase } : { unpushed };
}

export async function worktreeSafety(path: string, base: string): Promise<{ dirty: number } & UnpushedCount> {
  if (!existsSync(path)) return { dirty: 0, unpushed: 0 };
  const dirty = (await runGit(path, ['status', '--porcelain'])).split('\n').filter(Boolean).length;
  const branch = await currentBranch(path);
  const { against, notOnBase } = branch ? await compareTarget(path, branch, base) : { against: base, notOnBase: undefined };
  // Errors propagate: a failed count must not read as "nothing unpushed".
  const unpushed = Number((await runGit(path, ['rev-list', '--count', `${against}..HEAD`])).trim());
  return notOnBase ? { dirty, unpushed, notOnBase } : { dirty, unpushed };
}

export interface RemoteRef {
  remote: string;
  branch: string;
}

/** Fetches every remote and prunes deleted remote-tracking branches. Never prompts for credentials. */
export async function fetchRemotes(repo: string, timeoutMs = 15000): Promise<void> {
  await runGit(repo, ['fetch', '--all', '--prune'], {
    timeoutMs,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
}

/** Remote-tracking branches, one per refs/remotes/<remote>/<name>, skipping <remote>/HEAD. */
export async function listRemoteBranches(repo: string): Promise<RemoteRef[]> {
  const remotes = (await runGit(repo, ['remote'])).split('\n').filter(Boolean);
  const out = await runGit(repo, ['for-each-ref', '--format=%(refname)', 'refs/remotes']);
  const result: RemoteRef[] = [];
  for (const line of out.split('\n')) {
    if (!line.startsWith('refs/remotes/')) continue;
    const rest = line.slice('refs/remotes/'.length);
    const remote = remotes.filter((r) => rest.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
    if (!remote) continue;
    const branch = rest.slice(remote.length + 1);
    if (branch && branch !== 'HEAD') result.push({ remote, branch });
  }
  // for-each-ref sorts by refname ('-' before '/'), so restore `git remote` order (stable sort).
  result.sort((a, b) => remotes.indexOf(a.remote) - remotes.indexOf(b.remote));
  return result;
}

/** Every remote with its fetch URL, in `git remote` order. */
export async function listRemoteUrls(repo: string): Promise<Array<{ name: string; url: string }>> {
  const names = (await runGit(repo, ['remote'])).split('\n').filter(Boolean);
  return Promise.all(names.map(async (name) => ({ name, url: (await runGit(repo, ['remote', 'get-url', name])).trim() })));
}
