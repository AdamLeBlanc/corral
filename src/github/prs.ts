import { execFile } from 'node:child_process';
import { addWorktree, currentBranch, deleteBranch, listBranches, removeWorktree } from '../git/worktrees';

export interface PullRequest {
  number: number;
  title: string;
  /** The author's GitHub login. */
  author: string;
  headRefName: string;
  /** Login of the head repo's owner (the fork's owner for a fork PR). */
  headOwner: string;
  baseRefName: string;
  isCrossRepository: boolean;
}

/** The repository `gh` resolves PRs against (the base repo, not necessarily `origin`). */
export interface BaseRepo {
  nameWithOwner: string;
  url: string;
}

export type GhRunner = (cwd: string, args: string[], timeoutMs: number) => Promise<string>;

const PR_FIELDS = 'number,title,author,headRefName,headRepositoryOwner,baseRefName,isCrossRepository';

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
    headRepositoryOwner?: { login?: string }; baseRefName: string; isCrossRepository: boolean;
  }>;
  return raw.map((p) => ({
    number: p.number, title: p.title, author: p.author?.login ?? '', headRefName: p.headRefName,
    headOwner: p.headRepositoryOwner?.login ?? '', baseRefName: p.baseRefName, isCrossRepository: p.isCrossRepository,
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
 * edit, push) pointed at the fork. Throws with gh's message on failure.
 */
export async function checkoutPr(cwd: string, n: number, o: { run?: GhRunner; timeoutMs?: number } = {}): Promise<void> {
  await (o.run ?? runGh)(cwd, ['pr', 'checkout', String(n)], o.timeoutMs ?? 120000);
}

/**
 * Adds a worktree at path, detached at base, then lets `gh pr checkout` set up the PR's branch inside it. Returns
 * the branch gh checked out. If gh fails, the worktree is removed, and so is the PR's branch if gh had just created
 * it (expectedBranch, or whatever the worktree had checked out). A branch that already existed and that gh moved
 * stays where gh left it.
 */
export async function checkoutPrWorktree(
  repo: string,
  o: { path: string; base: string; number: number; expectedBranch: string; run?: GhRunner },
): Promise<string> {
  const before = new Set(await listBranches(repo));
  await addWorktree(repo, { path: o.path, branch: o.expectedBranch, base: o.base, existingBranch: false, detach: true });
  try {
    await checkoutPr(o.path, o.number, { run: o.run });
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
