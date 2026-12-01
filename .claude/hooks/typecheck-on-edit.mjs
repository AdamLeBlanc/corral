#!/usr/bin/env node
// @ts-check
// PostToolUse (Edit|Write): after editing a .ts file in the repo, run `npm run typecheck`
// and feed the errors back to Claude on failure.
import { isAbsolute, relative, resolve } from 'node:path';
import { isMain, nodeOk, readInput, repoRoot, runNpm, tail } from './lib.mjs';

/**
 * @param {string} filePath
 * @param {string} root
 */
export function shouldTypecheck(filePath, root) {
  if (!filePath.endsWith('.ts')) return false;
  const rel = relative(root, resolve(root, filePath));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(/[\\/]/).includes('node_modules');
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const root = repoRoot(input);
  const file = input.tool_input?.file_path;
  if (typeof file === 'string' && shouldTypecheck(file, root) && nodeOk(root)) {
    const { ok, output } = runNpm(root, 'typecheck');
    if (!ok) {
      process.stderr.write(`npm run typecheck failed after editing ${file}:\n${tail(output, 40)}\n`);
      process.exit(2);
    }
  }
}
