import { execFile } from 'node:child_process';
import { addWorktree, currentBranch, deleteBranch, listBranches, removeWorktree, type BranchUpstream } from '../git/worktrees';

export interface PullRequest {
  number: number;
  title: string;
  /** The author's GitHub login. */
  author: string;
  headRefName: string;
  /** Login of the head repo's owner (the fork's owner for a fork PR). */
  headOwner: string;
  /** The head repo's name, without the owner. */
  headRepo: string;
  baseRefName: string;
  isCrossRepository: boolean;
}

/** The repository `gh` resolves PRs against (the base repo, not necessarily `origin`). */
export interface BaseRepo {
  nameWithOwner: string;
  url: string;
}

export type GhRunner = (cwd: string, args: string[], timeoutMs: number) => Promise<string>;

const PR_FIELDS = 'number,title,author,headRefName,headRepositoryOwner,headRepository,baseRefName,isCrossRepository';

/** Runs gh with argv (no shell). gh and git prompts are disabled so a signed-out gh fails instead of waiting. */
const runGh: GhRunner = (cwd, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(
      'gh',
      args,
      {
        cwd, timeout: timeoutMs, encoding: 'utf8',
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1' },
      },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });

/** Throws on malformed JSON. */
export function parsePrList(json: string): PullRequest[] {
  const raw = JSON.parse(json) as Array<{
    number: number; title: string; author?: { login?: string }; headRefName: string;
    headRepositoryOwner?: { login?: string }; headRepository?: { name?: string }; baseRefName: string;
    isCrossRepository: boolean;
  }>;
  return raw.map((p) => ({
    number: p.number, title: p.title, author: p.author?.login ?? '', headRefName: p.headRefName,
    headOwner: p.headRepositoryOwner?.login ?? '', headRepo: p.headRepository?.name ?? '', baseRefName: p.baseRefName, isCrossRepository: p.isCrossRepository,
  }));
}

/** Throws on malformed JSON. */
export function parseRepoView(json: string): BaseRepo {
  const raw = JSON.parse(json) as BaseRepo;
  return { nameWithOwner: raw.nameWithOwner, url: raw.url };
}

/** `owner/name` from an https, ssh:// or scp-style (`git@host:owner/name.git`) URL, lowercased. */
function ownerAndName(url: string): string {
  const parts = url.trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).filter(Boolean);
  return parts.slice(-2).join('/').toLowerCase();
}

/** The first remote whose URL points at nameWithOwner, or null. */
export function remoteForRepo(remotes: Array<{ name: string; url: string }>, nameWithOwner: string): string | null {
  const want = nameWithOwner.toLowerCase();
  return remotes.find((r) => ownerAndName(r.url) === want)?.name ?? null;
}

/**
 * Which local branches belong to which PR, decided by the branch's upstream config and never, for a fork PR, by
 * name alone: two forks often share a head name (GitHub's web editor names every fork branch `patch-1`), and a fork's
 * `develop` is not yours. A branch belongs to a PR when it pulls from
 * - `refs/pull/<n>/head` on the base repo (gh's setup for a fork PR without maintainer edits), or
 * - `refs/heads/<head>` on the PR's head repo, given as a URL or a remote name (gh's other setups).
 * A same-repo PR also owns a branch of its head's name whose upstream is not some other repo: its author's own
 * branch, even when pushed without -u (no upstream, or still `origin` + `refs/heads/main`).
 */
export function matchPrBranches(o: {
  branches: string[];
  upstreams: Map<string, BranchUpstream>;
  remotes: Array<{ name: string; url: string }>;
  baseRepo: string;
  prs: PullRequest[];
}): Map<string, PullRequest> {
  const repoOf = (remote: string | null): string | null => {
    if (!remote) return null;
    const url = o.remotes.find((r) => r.name === remote)?.url ?? (/[:/]/.test(remote) ? remote : null);
    return url ? ownerAndName(url) : null;
  };
  const base = o.baseRepo.toLowerCase();
  const result = new Map<string, PullRequest>();
  for (const branch of o.branches) {
    const up = o.upstreams.get(branch);
    let pr: PullRequest | undefined;
    const repo = repoOf(up?.remote ?? null);
    const pull = /^refs\/pull\/(\d+)\/head$/.exec(up?.merge ?? '');
    if (pull) {
      if (repo === base) pr = o.prs.find((p) => p.number === Number(pull[1]));
    } else if (repo && up?.merge?.startsWith('refs/heads/')) {
      const head = up.merge.slice('refs/heads/'.length);
      const [owner, name] = repo.split('/');
      pr = o.prs.find((p) => p.headRefName === head && p.headOwner.toLowerCase() === owner
        && (!p.headRepo || p.headRepo.toLowerCase() === name));
    }
    if (!pr && !pull && (repo === null || repo === base)) {
      pr = o.prs.find((p) => !p.isCrossRepository && p.headRefName === branch);
    }
    if (pr) result.set(branch, pr);
  }
  return result;
}

/**
 * Open PRs and the base repo they belong to. Null whenever gh can't answer (missing, signed out, timed out,
 * not a GitHub repo, unexpected output): callers then show no PRs.
 */
export async function listOpenPrs(
  repo: string,
  o: { run?: GhRunner; timeoutMs?: number } = {},
): Promise<{ prs: PullRequest[]; base: BaseRepo } | null> {
  const run = o.run ?? runGh;
  const timeoutMs = o.timeoutMs ?? 10000;
  try {
    const [prs, base] = await Promise.all([
      run(repo, ['pr', 'list', '--state', 'open', '--limit', '100', '--json', PR_FIELDS], timeoutMs),
      run(repo, ['repo', 'view', '--json', 'nameWithOwner,url'], timeoutMs),
    ]);
    return { prs: parsePrList(prs), base: parseRepoView(base) };
  } catch {
    return null;
  }
}

/**
 * Runs `gh pr checkout <n>` in cwd (a fresh worktree), so the branch is set up exactly as gh does it: a same-repo
 * PR gets its real branch tracking the remote, a fork PR its head branch with pull (and, when maintainers may
 * edit, push) pointed at the fork. `branch` names the local branch (`--branch`), so gh never reuses another PR's
 * branch of the same name. Throws with gh's message on failure.
 */
export async function checkoutPr(
  cwd: string,
  n: number,
  o: { branch?: string; run?: GhRunner; timeoutMs?: number } = {},
): Promise<void> {
  const args = ['pr', 'checkout', String(n), ...(o.branch ? ['--branch', o.branch] : [])];
  await (o.run ?? runGh)(cwd, args, o.timeoutMs ?? 120000);
}

/**
 * Adds a worktree at path, detached at base, then lets `gh pr checkout` set up the PR's branch inside it, named
 * ghBranch when given (else gh names it; expectedBranch is the name expected). Returns the branch gh checked out. If gh fails, the worktree is removed, and so is the PR's branch if gh had just created
 * it (expectedBranch, or whatever the worktree had checked out). A branch that already existed and that gh moved
 * stays where gh left it.
 */
export async function checkoutPrWorktree(
  repo: string,
  o: { path: string; base: string; number: number; expectedBranch: string; ghBranch?: string; run?: GhRunner },
): Promise<string> {
  const before = new Set(await listBranches(repo));
  await addWorktree(repo, { path: o.path, branch: o.expectedBranch, base: o.base, existingBranch: false, detach: true });
  try {
    await checkoutPr(o.path, o.number, { branch: o.ghBranch, run: o.run });
    const checkedOut = await currentBranch(o.path);
    if (!checkedOut) throw new Error(`gh pr checkout ${o.number} did not leave a branch checked out.`);
    return checkedOut;
  } catch (e) {
    // Only the PR's own branch: other agents may be creating branches in this repo at the same moment.
    const own = new Set([o.expectedBranch, await currentBranch(o.path).catch(() => null)]);
    await removeWorktree(repo, o.path, { force: true }).catch(() => undefined);
    const now = new Set(await listBranches(repo).catch(() => [] as string[]));
    for (const b of own) {
      if (b && now.has(b) && !before.has(b)) await deleteBranch(repo, b).catch(() => undefined);
    }
    throw e;
  }
}
