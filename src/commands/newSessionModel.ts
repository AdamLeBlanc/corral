import { basename } from 'node:path';
import type { Gpu } from '../env/gpu';
import { branchDirName, type RemoteRef } from '../git/worktrees';
import type { WorktreeState } from '../model/types';
import { sanitizeSessionName } from '../tmux/client';
import type { LaunchRequest } from '../services/sessionLauncher';

export type WorktreeChoice =
  | { type: 'new'; label: string; description?: string }
  | { type: 'newWithBase'; label: string; description?: string }
  | { type: 'branch'; label: string; description?: string; branch: string }
  | { type: 'existing'; label: string; description?: string; path: string; branch: string | null }
  | { type: 'remote'; label: string; description: string; branch: string; remote: string };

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
 * New, choose-base, then orphaned non-main, other non-main, main, local branches without a worktree,
 * and finally remote-only branches.
 */
export function orderWorktreeChoices(
  worktrees: WorktreeLike[],
  branches: string[] = [],
  remotes: RemoteRef[] = [],
): WorktreeChoice[] {
  const existing = (w: WorktreeLike): WorktreeChoice => ({
    type: 'existing',
    label: w.branch ?? basename(w.path),
    description: w.state === 'orphaned' ? 'orphaned' : undefined,
    path: w.path,
    branch: w.branch,
  });
  const rest = worktrees.filter((w) => w.state !== 'main');
  return [
    { type: 'new', label: '$(add) New worktree…' },
    { type: 'newWithBase', label: '$(git-branch) Choose base…', description: 'new worktree from a chosen base branch' },
    ...rest.filter((w) => w.state === 'orphaned').map(existing),
    ...rest.filter((w) => w.state !== 'orphaned').map(existing),
    ...worktrees.filter((w) => w.state === 'main').map(existing),
    ...branches
      .filter((b) => !worktrees.some((w) => w.branch === b))
      .map((b): WorktreeChoice => ({ type: 'branch', label: `$(git-branch) ${b}`, description: 'existing branch', branch: b })),
    ...remoteBranchChoices(remotes, [...branches, ...worktrees.flatMap((w) => (w.branch ? [w.branch] : []))]),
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

export function defaultSessionName(repo: string, branch: string): string {
  return sanitizeSessionName(`${basename(repo)}-${branchDirName(branch)}`);
}

/** Synchronous part of branch-name validation; git check-ref-format runs separately. */
export function validateNewBranchName(name: string, existing: string[]): string | null {
  if (name.trim() === '') return 'A branch name is required';
  if (existing.includes(name)) return `Branch ${name} already exists`;
  return null;
}
