import { readFileSync } from 'node:fs';

export const OLD_NAME_RE = /agentTmux|agent-tmux|atm_|ATM_|atmId|Agent tmux|\batm[-_]|['"`]atm['"`]/i;

/** Case-sensitive: old `Atm`-prefixed type names such as `AtmTags`. */
export const OLD_TYPE_NAME_RE = /\bAtm[A-Z]/;

/** Returns "file:line: text" for every line in the given files that matches an old name. */
export function findOldNames(files: string[]): string[] {
  const hits: string[] = [];
  for (const file of files) {
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (OLD_NAME_RE.test(line) || OLD_TYPE_NAME_RE.test(line)) hits.push(`${file}:${i + 1}: ${line.trim()}`);
      });
  }
  return hits;
}
