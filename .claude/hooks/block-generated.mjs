#!/usr/bin/env node
// @ts-check
// PreToolUse (Edit|Write): refuse edits to build output and dependencies.
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { isMain, readInput, repoRoot } from './lib.mjs';

/**
 * True for files under <root>/dist/, any node_modules/, and *.vsix packages.
 * @param {string} filePath absolute, or relative to repoRoot
 * @param {string} repoRoot
 */
export function isGenerated(filePath, repoRoot) {
  const rel = relative(repoRoot, resolve(repoRoot, filePath));
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return false;
  const parts = rel.split(sep);
  return parts[0] === 'dist' || parts.includes('node_modules') || rel.endsWith('.vsix');
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const file = input.tool_input?.file_path;
  if (typeof file === 'string' && isGenerated(file, repoRoot(input))) {
    process.stderr.write(
      `${file} is generated (dist/, *.vsix or node_modules/). Edit the sources in src/ and run \`npm run build\` (or \`npm run package\` for the .vsix, \`npm install\` for dependencies) instead.\n`,
    );
    process.exit(2);
  }
}
