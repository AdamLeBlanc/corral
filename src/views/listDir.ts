import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { sortEntries, type DirEntry } from '../model/worktreesTree';

/**
 * The entries of one folder of a worktree (rel = '' for its root), sorted, without `.git` (a folder in the
 * main worktree, a file in linked ones). Symlinks to folders count as folders; a broken link is a file.
 * Rejects when the folder can't be read (missing, no permission), so the caller can retry later.
 */
export async function listDir(root: string, rel: string): Promise<DirEntry[]> {
  const abs = path.join(root, rel);
  const entries = await fs.readdir(abs, { withFileTypes: true });
  const out = await Promise.all(
    entries
      .filter((e) => e.name !== '.git')
      .map(async (e): Promise<DirEntry> => {
        let isDir = e.isDirectory();
        if (e.isSymbolicLink()) isDir = await fs.stat(path.join(abs, e.name)).then((s) => s.isDirectory(), () => false);
        return { name: e.name, relPath: rel ? `${rel}/${e.name}` : e.name, isDir };
      }),
  );
  return sortEntries(out);
}
