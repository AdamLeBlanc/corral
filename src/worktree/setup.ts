import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { glob } from 'tinyglobby';
import type { WorktreeSetupConfig } from '../config/repoConfig';
import { userShell } from '../env/shell';

async function exists(p: string): Promise<boolean> {
  try {
    await fs.lstat(p);
    return true;
  } catch {
    return false;
  }
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** `data/` and `data` name the same path; a trailing separator breaks symlink(). */
const stripTrailingSep = (p: string): string => p.replace(/[\\/]+$/, '');

/**
 * Copies `copy` globs and symlinks `link` paths from the main worktree. Never throws for a single entry:
 * entries that already exist or are missing are listed in `skipped`, and failures as `<entry> (<error>)`.
 */
export async function runWorktreeSetup(
  mainPath: string,
  newPath: string,
  cfg: WorktreeSetupConfig,
): Promise<{ copied: string[]; linked: string[]; skipped: string[] }> {
  const copied: string[] = [];
  const linked: string[] = [];
  const skipped: string[] = [];

  if (cfg.copy.length > 0) {
    let matches: string[] = [];
    try {
      matches = await glob(cfg.copy, { cwd: mainPath, dot: true, onlyFiles: true, followSymbolicLinks: false, ignore: ['.git/**'] });
    } catch (e) {
      skipped.push(...cfg.copy.map((g) => `${g} (${errText(e)})`));
    }
    for (const rel of matches) {
      try {
        const dest = path.join(newPath, rel);
        if (await exists(dest)) continue;
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.copyFile(path.join(mainPath, rel), dest);
        copied.push(rel);
      } catch (e) {
        skipped.push(`${rel} (${errText(e)})`);
      }
    }
  }

  for (const entry of cfg.link) {
    const rel = stripTrailingSep(entry);
    try {
      const src = path.join(mainPath, rel);
      const dest = path.join(newPath, rel);
      if (rel === '' || (await exists(dest)) || !(await exists(src))) {
        skipped.push(rel || entry);
        continue;
      }
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.symlink(src, dest);
      linked.push(rel);
    } catch (e) {
      skipped.push(`${rel} (${errText(e)})`);
    }
  }
  return { copied, linked, skipped };
}

export function setupCommandArgv(cfg: WorktreeSetupConfig, shell: string = userShell()): string[] | null {
  return cfg.setup.trim() === '' ? null : [shell, '-lc', cfg.setup];
}
