import { promises as fs } from 'node:fs';
import * as path from 'node:path';

export interface WorktreeSetupConfig {
  copy: string[];
  link: string[];
  setup: string;
  env: Record<string, string>;
}

const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isStrMap = (v: unknown): v is Record<string, string> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string');

/** Keeps only well-typed keys. */
function pick(raw: unknown): Partial<WorktreeSetupConfig> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: Partial<WorktreeSetupConfig> = {};
  if (isStrArray(r.copy)) out.copy = r.copy;
  if (isStrArray(r.link)) out.link = r.link;
  if (typeof r.setup === 'string') out.setup = r.setup;
  if (isStrMap(r.env)) out.env = r.env;
  return out;
}

/** `<repo>/.agent-tmux.json` overrides settings key by key; missing/invalid input is ignored. */
export async function loadRepoConfig(repo: string, fromSettings: Partial<WorktreeSetupConfig>): Promise<WorktreeSetupConfig> {
  let fromFile: Partial<WorktreeSetupConfig> = {};
  try {
    fromFile = pick(JSON.parse(await fs.readFile(path.join(repo, '.agent-tmux.json'), 'utf8')));
  } catch {
    // missing or unparsable
  }
  return { copy: [], link: [], setup: '', env: {}, ...pick(fromSettings), ...fromFile };
}
