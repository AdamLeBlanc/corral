import { existsSync } from 'node:fs';
import { runGit } from './exec';

export type ChangeKind = 'A' | 'M' | 'D' | 'R' | 'U';
export interface ChangedFile {
  path: string;
  kind: ChangeKind;
  oldPath?: string;
}

function kindOf(status: string): ChangeKind {
  switch (status[0]) {
    case 'A':
      return 'A';
    case 'D':
      return 'D';
    default:
      return 'M';
  }
}

async function mergeBase(worktree: string, base: string): Promise<string> {
  try {
    return (await runGit(worktree, ['merge-base', base, 'HEAD'])).trim() || 'HEAD';
  } catch {
    return 'HEAD';
  }
}

export async function changedFiles(
  worktree: string,
  o: { mode: 'branch' | 'uncommitted'; base: string },
): Promise<{ files: ChangedFile[]; leftRef: string }> {
  if (!existsSync(worktree)) return { files: [], leftRef: 'HEAD' };
  const leftRef = o.mode === 'branch' ? await mergeBase(worktree, o.base) : 'HEAD';
  const files: ChangedFile[] = [];
  const tokens = (await runGit(worktree, ['diff', '--name-status', '-z', '-M', leftRef])).split('\0');
  for (let i = 0; i < tokens.length; ) {
    const status = tokens[i++];
    if (!status) continue;
    if (status[0] === 'R' || status[0] === 'C') {
      const oldPath = tokens[i++];
      const path = tokens[i++];
      files.push(status[0] === 'R' ? { path, kind: 'R', oldPath } : { path, kind: 'A' });
    } else {
      files.push({ path: tokens[i++], kind: kindOf(status) });
    }
  }
  const untracked = (await runGit(worktree, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0');
  for (const path of untracked) if (path) files.push({ path, kind: 'U' });
  return { files, leftRef };
}

export async function aheadBehind(worktree: string, base: string): Promise<{ ahead: number; behind: number }> {
  if (!existsSync(worktree)) return { ahead: 0, behind: 0 };
  // Errors propagate (callers decide how to degrade); only a missing dir is a documented zero.
  const [behind, ahead] = (await runGit(worktree, ['rev-list', '--left-right', '--count', `${base}...HEAD`]))
    .trim()
    .split(/\s+/)
    .map(Number);
  return { ahead, behind };
}

export async function listTrackedAndUntracked(worktree: string): Promise<string[]> {
  if (!existsSync(worktree)) return [];
  const out = await runGit(worktree, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']);
  return [...new Set(out.split('\0').filter(Boolean))];
}

/** Gitignored paths in the worktree; a wholly ignored folder is one `dir/` entry. */
export async function listIgnored(worktree: string): Promise<string[]> {
  if (!existsSync(worktree)) return [];
  const out = await runGit(worktree, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']);
  return out.split('\0').filter(Boolean);
}

/** File contents at ref, or '' if the file doesn't exist there. */
export async function showFileAtRef(worktree: string, ref: string, path: string): Promise<string> {
  try {
    return await runGit(worktree, ['show', `${ref}:${path}`]);
  } catch {
    return '';
  }
}
