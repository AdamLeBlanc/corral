import { execFile } from 'node:child_process';

export interface PullRequest {
  number: number;
  title: string;
  /** The author's GitHub login. */
  author: string;
  headRefName: string;
  baseRefName: string;
  isCrossRepository: boolean;
}

/** The repository `gh` resolves PRs against (the base repo, not necessarily `origin`). */
export interface BaseRepo {
  nameWithOwner: string;
  url: string;
}

export type GhRunner = (cwd: string, args: string[], timeoutMs: number) => Promise<string>;

const PR_FIELDS = 'number,title,author,headRefName,baseRefName,isCrossRepository';

/** Runs gh with argv (no shell). Prompts are disabled so a signed-out gh fails instead of waiting. */
const runGh: GhRunner = (cwd, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(
      'gh',
      args,
      { cwd, timeout: timeoutMs, encoding: 'utf8', env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });

/** Throws on malformed JSON. */
export function parsePrList(json: string): PullRequest[] {
  const raw = JSON.parse(json) as Array<{
    number: number; title: string; author?: { login?: string }; headRefName: string; baseRefName: string;
    isCrossRepository: boolean;
  }>;
  return raw.map((p) => ({
    number: p.number, title: p.title, author: p.author?.login ?? '', headRefName: p.headRefName,
    baseRefName: p.baseRefName, isCrossRepository: p.isCrossRepository,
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
