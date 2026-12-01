import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'smol-toml';

/** Reads the user's own Codex `notify` command so it can be chained. Null when absent or unreadable. */
export async function readUserCodexNotify(
  configPath: string = join(homedir(), '.codex', 'config.toml'),
): Promise<string[] | null> {
  try {
    const parsed = parse(await readFile(configPath, 'utf8'));
    const notify = parsed.notify;
    if (Array.isArray(notify) && notify.length > 0 && notify.every((s) => typeof s === 'string')) {
      return notify as string[];
    }
    return null;
  } catch {
    return null;
  }
}
