#!/usr/bin/env node
// @ts-check
// Stop: when src/ or test/ has uncommitted changes, run `npm test` and refuse to stop on failure.
// stop_hook_active means Claude is already continuing because of this hook: let it stop (no loops).
import { spawnSync } from 'node:child_process';
import { isMain, nodeOk, readInput, repoRoot, runNpm, tail } from './lib.mjs';

/**
 * @param {{ stop_hook_active?: boolean }} input
 * @param {string[]} changedFiles repo-relative paths
 */
export function shouldRun(input, changedFiles) {
  if (input.stop_hook_active) return false;
  return changedFiles.some((f) => f.startsWith('src/') || f.startsWith('test/'));
}

/**
 * Repo-relative paths from `git status --porcelain -z` (both sides of a rename).
 * @param {string} root
 */
export function changedFiles(root) {
  const r = spawnSync('git', ['status', '--porcelain', '-z'], { cwd: root, encoding: 'utf8' });
  if (r.error || r.status !== 0) return [];
  return r.stdout
    .split('\0')
    .filter(Boolean)
    .map((entry) => (/^[ MADRCUT?!]{2} /.test(entry) ? entry.slice(3) : entry));
}

/** Vitest's failure lines plus the summary at the end. */
function failureSummary(output) {
  const lines = output.split('\n');
  const failures = [...new Set(lines.filter((l) => /^\s*(FAIL|×|✗)\s/.test(l)).map((l) => l.trim()))].slice(0, 20);
  return [...failures, '', tail(output, 30)].join('\n').trim();
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const root = repoRoot(input);
  if (shouldRun(input, changedFiles(root)) && nodeOk(root)) {
    const { ok, output } = runNpm(root, 'test');
    if (!ok) {
      process.stderr.write(`npm test fails with the current changes in src/ or test/. Fix them before stopping:\n${failureSummary(output)}\n`);
      process.exit(2);
    }
  }
}
