import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { glob } from 'tinyglobby';
import type { WorktreeSetupConfig } from '../config/repoConfig';

async function exists(p: string): Promise<boolean> {
  try {
    await fs.lstat(p);
    return true;
  } catch {
    return false;
  }
}

export async function runWorktreeSetup(
  mainPath: string,
  newPath: string,
  cfg: WorktreeSetupConfig,
): Promise<{ copied: string[]; linked: string[]; skipped: string[] }> {
  const copied: string[] = [];
  const linked: string[] = [];
  const skipped: string[] = [];

  if (cfg.copy.length > 0) {
    const matches = await glob(cfg.copy, { cwd: mainPath, dot: true, onlyFiles: true, followSymbolicLinks: false, ignore: ['.git/**'] });
    for (const rel of matches) {
      const dest = path.join(newPath, rel);
      if (await exists(dest)) continue;
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(path.join(mainPath, rel), dest);
      copied.push(rel);
    }
  }

  for (const rel of cfg.link) {
    const src = path.join(mainPath, rel);
    const dest = path.join(newPath, rel);
    if ((await exists(dest)) || !(await exists(src))) {
      skipped.push(rel);
      continue;
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.symlink(src, dest);
    linked.push(rel);
  }
  return { copied, linked, skipped };
}

export function setupCommandArgv(cfg: WorktreeSetupConfig, shell: string = process.env.SHELL || '/bin/sh'): string[] | null {
  return cfg.setup.trim() === '' ? null : [shell, '-lc', cfg.setup];
}
