import { basename } from 'node:path';
import type { Gpu } from '../env/gpu';
import type { RemoteRef } from '../git/worktrees';
import type { PullRequest } from '../github/prs';
import type { WorktreeState } from '../model/types';
import { sanitizeSessionName } from '../tmux/client';
import type { LaunchRequest } from '../services/sessionLauncher';

export type WorktreeChoice =
  | { type: 'new'; label: string; description?: string }
  | { type: 'newWithBase'; label: string; description?: string }
  | { type: 'branch'; label: string; description?: string; branch: string }
  | { type: 'existing'; label: string; description?: string; path: string; branch: string | null }
  | { type: 'remote'; label: string; description: string; branch: string; remote: string }
  | { type: 'pr'; label: string; description: string; pr: PullRequest };

/**
 * The local branch `gh pr checkout` would pick for a PR: the head branch's name, or `<owner>/<name>` for a fork PR
 * whose head branch has the same name as the default branch (gh avoids shadowing it). Only the first choice of
 * prBranchName, which then passes the name to gh.
 */
export function prLocalBranch(pr: PullRequest, defaultBranch: string): string {
  const short = defaultBranch.slice(defaultBranch.indexOf('/') + 1); // origin/release/2 → release/2
  return pr.isCrossRepository && pr.headRefName === short ? `${pr.headOwner}/${pr.headRefName}` : pr.headRefName;
}

/**
 * The local branch to check a PR out into, passed to `gh pr checkout --branch`. The branch the PR already owns
 * (prBranches, from matchPrBranches) if there is one; else gh's own name, then `<owner>/<head>`, then `pr-<n>`
 * (`-2`, `-3`, … after it), whichever no local branch has. So a second fork's `patch-1` never lands on the first's.
 */
export function prBranchName(
  pr: PullRequest, defaultBranch: string, branches: string[], prBranches: Map<string, PullRequest>,
): string {
  for (const [b, p] of prBranches) if (p.number === pr.number) return b;
  const taken = new Set(branches);
  const free = [prLocalBranch(pr, defaultBranch), `${pr.headOwner}/${pr.headRefName}`, `pr-${pr.number}`]
    .find((b) => !taken.has(b));
  if (free) return free;
  let n = 2;
  while (taken.has(`pr-${pr.number}-${n}`)) n++;
  return `pr-${pr.number}-${n}`;
}

/**
 * The `--branch` to give gh: none when the name is the head branch's own, so gh still applies its own naming (it
 * prefixes a fork head that would shadow the default branch, which prLocalBranch can only guess).
 */
export function prGhBranch(pr: PullRequest, branch: string): string | undefined {
  return branch === pr.headRefName ? undefined : branch;
}

/** Marks every picker row that comes from a PR. In the label, so typing "PR" filters to them. */
const PR_TAG = ' (PR)';

export interface WorktreeLike {
  path: string;
  branch: string | null;
  state: WorktreeState;
}

/**
 * Remote branches with no local branch of the same name, one choice per name. The first remote that
 * has the name is the tracking source; the description lists every remote that has it.
 */
export function remoteBranchChoices(remotes: RemoteRef[], localBranches: string[]): WorktreeChoice[] {
  const local = new Set(localBranches);
  const byBranch = new Map<string, string[]>();
  for (const { remote, branch } of remotes) {
    if (local.has(branch)) continue;
    const sources = byBranch.get(branch);
    if (sources) sources.push(remote);
    else byBranch.set(branch, [remote]);
  }
  return [...byBranch].map(([branch, sources]): WorktreeChoice => ({
    type: 'remote',
    label: `$(cloud) ${branch}`,
    description: `remote branch · ${sources.join(', ')}`,
    branch,
    remote: sources[0],
  }));
}

/**
 * New, choose-base, then orphaned non-main, other non-main, main, open PRs without a worktree, local branches
 * without a worktree, and finally remote-only branches. prBranches says which local branch belongs to which PR
 * (matchPrBranches): a PR whose branch has a worktree shows on that worktree's row instead of its own. A same-repo
 * PR's branch is not listed again as a remote branch: the PR row checks out that same branch.
 */
export function orderWorktreeChoices(
  worktrees: WorktreeLike[],
  branches: string[] = [],
  remotes: RemoteRef[] = [],
  prs: PullRequest[] = [],
  prBranches: Map<string, PullRequest> = new Map(),
): WorktreeChoice[] {
  const sameRepoHeads = new Set(prs.filter((p) => !p.isCrossRepository).map((p) => p.headRefName));
  const existing = (w: WorktreeLike): WorktreeChoice => {
    const pr = w.branch ? prBranches.get(w.branch) : undefined;
    const parts = [...(w.state === 'orphaned' ? ['orphaned'] : []), ...(pr ? [`PR #${pr.number}`] : [])];
    return {
      type: 'existing',
      label: `${w.branch ?? basename(w.path)}${pr ? PR_TAG : ''}`,
      description: parts.length > 0 ? parts.join(' · ') : undefined,
      path: w.path,
      branch: w.branch,
    };
  };
  const hasWorktree = (b: string): boolean => worktrees.some((w) => w.branch === b);
  const prsWithWorktree = new Set(worktrees.flatMap((w) => (w.branch ? [prBranches.get(w.branch)?.number] : [])));
  const rest = worktrees.filter((w) => w.state !== 'main');
  return [
    { type: 'new', label: '$(add) New worktree…' },
    { type: 'newWithBase', label: '$(git-branch) Choose base…', description: 'new worktree from a chosen base branch' },
    ...rest.filter((w) => w.state === 'orphaned').map(existing),
    ...rest.filter((w) => w.state !== 'orphaned').map(existing),
    ...worktrees.filter((w) => w.state === 'main').map(existing),
    ...prs
      .filter((p) => !prsWithWorktree.has(p.number))
      .map((p): WorktreeChoice => ({
        type: 'pr',
        label: `$(git-pull-request) #${p.number} ${p.title}${PR_TAG}`,
        description: `${p.author} · ${p.isCrossRepository ? 'fork' : 'branch'}`,
        pr: p,
      })),
    // A PR's local branch stays listed beside its PR, so it can still be opened as it is.
    ...branches
      .filter((b) => !hasWorktree(b))
      .map((b): WorktreeChoice => {
        const pr = prBranches.get(b);
        return {
          type: 'branch', label: `$(git-branch) ${b}${pr ? PR_TAG : ''}`, branch: b,
          description: pr ? `existing branch · PR #${pr.number}` : 'existing branch',
        };
      }),
    ...remoteBranchChoices(
      remotes.filter((r) => !sameRepoHeads.has(r.branch)),
      [...branches, ...worktrees.flatMap((w) => (w.branch ? [w.branch] : []))],
    ),
  ];
}

export type GpuSelection = LaunchRequest['gpu'];
export interface GpuChoice {
  label: string;
  description?: string;
  value: GpuSelection | 'custom';
}

/** `used by` source: the registry's env for a session holds CUDA_VISIBLE_DEVICES. */
export function gpuChoices(gpus: Gpu[], sessions: Array<{ sessionName: string; env: Record<string, string> }>): GpuChoice[] {
  const usedBy = (index: number): string[] => {
    const names = sessions
      .filter((s) => (s.env.CUDA_VISIBLE_DEVICES ?? '').split(',').some((x) => x.trim() === String(index)))
      .map((s) => s.sessionName);
    return names.length > 0 ? [`used by: ${names.join(', ')}`] : [];
  };
  // Every item states the exact CUDA_VISIBLE_DEVICES it sets. The no-GPU label avoids the word "GPU",
  // because QuickPick filters on labels and would otherwise float it to the top when typing "gpu".
  return [
    { label: 'All GPUs', description: 'CUDA_VISIBLE_DEVICES unset', value: { mode: 'unset' } },
    ...gpus.map((g) => ({
      label: `GPU ${g.index}: ${g.name} — ${g.memUsedMiB}/${g.memTotalMiB} MiB`,
      description: [`CUDA_VISIBLE_DEVICES=${g.index}`, ...usedBy(g.index)].join(' · '),
      value: { mode: 'ids', ids: [g.index] } as GpuSelection,
    })),
    { label: 'CPU only', description: 'CUDA_VISIBLE_DEVICES empty: hides every GPU', value: { mode: 'none' } },
    { label: 'Custom…', description: 'comma-separated indices', value: 'custom' },
  ];
}

export function parseGpuList(text: string): number[] | null {
  const parts = text.split(',').map((p) => p.trim());
  if (parts.length === 0 || !parts.every((p) => /^\d+$/.test(p))) return null;
  return parts.map(Number);
}

/**
 * The last segment of the branch (`feat/demo` → `demo`). The repo's default branch, `HEAD` and detached
 * worktrees get the repo name in front, because a bare `main` would clash across repos.
 */
export function defaultSessionName(repo: string, branch: string, o: { defaultBranch: string; detached?: boolean }): string {
  const last = (b: string): string => b.slice(b.lastIndexOf('/') + 1);
  const name = last(branch);
  const prefixed = o.detached || name === 'HEAD' || name === last(o.defaultBranch);
  return sanitizeSessionName(prefixed ? `${basename(repo)}-${name}` : name);
}

/** Synchronous part of branch-name validation; git check-ref-format runs separately. */
export function validateNewBranchName(name: string, existing: string[]): string | null {
  if (name.trim() === '') return 'A branch name is required';
  if (existing.includes(name)) return `Branch ${name} already exists`;
  return null;
}
