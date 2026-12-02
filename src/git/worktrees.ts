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
  o: { path: string; branch: string; base?: string; track?: string; existingBranch: boolean },
): Promise<void> {
  const start = o.base;
  const args = o.existingBranch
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

export async function currentBranch(path: string): Promise<string | null> {
  try {
    return (await runGit(path, ['symbolic-ref', '--short', '-q', 'HEAD'])).trim() || null;
  } catch {
    return null;
  }
}

export async function listBranches(repo: string): Promise<string[]> {
  const out = await runGit(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  return out.split('\n').filter(Boolean);
}

/**
 * Commits on a branch that its upstream (or, without one, the base) does not have. Works from the
 * branch ref, so it still answers after the worktree directory is gone. Errors propagate.
 */
export async function branchSafety(repo: string, branch: string, base: string): Promise<{ unpushed: number }> {
  let upstream: string | null = null;
  try {
    upstream = (await runGit(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', `refs/heads/${branch}@{upstream}`])).trim();
  } catch {
    // no upstream configured
  }
  const unpushed = Number((await runGit(repo, ['rev-list', '--count', `${upstream ?? base}..refs/heads/${branch}`])).trim());
  return { unpushed };
}

export async function worktreeSafety(path: string, base: string): Promise<{ dirty: number; unpushed: number }> {
  if (!existsSync(path)) return { dirty: 0, unpushed: 0 };
  const dirty = (await runGit(path, ['status', '--porcelain'])).split('\n').filter(Boolean).length;
  let upstream: string | null = null;
  try {
    upstream = (await runGit(path, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])).trim();
  } catch {
    // no upstream configured
  }
  // Errors propagate: a failed count must not read as "nothing unpushed".
  const unpushed = Number((await runGit(path, ['rev-list', '--count', `${upstream ?? base}..HEAD`])).trim());
  return { dirty, unpushed };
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

/**
 * Fetches a GitHub PR's head (`refs/pull/<n>/head`) from source (a remote name or URL) into a local branch,
 * then points the branch's upstream at the PR so `git pull` brings in new commits. The fetch is never forced:
 * git refuses, and this throws, if it would drop local commits on the branch.
 *
 * The upstream is stored as the remote's URL, not its name: `git pull` from a named remote only fetches that
 * remote's configured refspecs (which don't include refs/pull/*), while from a URL it fetches the merge ref.
 */
export async function fetchPullRequest(repo: string, o: { source: string; number: number; branch: string }): Promise<void> {
  const prRef = `refs/pull/${o.number}/head`;
  await runGit(repo, ['fetch', o.source, `${prRef}:refs/heads/${o.branch}`], {
    timeoutMs: 60000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  const names = (await runGit(repo, ['remote'])).split('\n').filter(Boolean);
  const url = names.includes(o.source) ? (await runGit(repo, ['remote', 'get-url', o.source])).trim() : o.source;
  await runGit(repo, ['config', `branch.${o.branch}.remote`, url]);
  await runGit(repo, ['config', `branch.${o.branch}.merge`, prRef]);
}

/** Every remote with its fetch URL, in `git remote` order. */
export async function listRemoteUrls(repo: string): Promise<Array<{ name: string; url: string }>> {
  const names = (await runGit(repo, ['remote'])).split('\n').filter(Boolean);
  return Promise.all(names.map(async (name) => ({ name, url: (await runGit(repo, ['remote', 'get-url', name])).trim() })));
}
