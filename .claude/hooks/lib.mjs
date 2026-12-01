// @ts-check
// Shared helpers for the Corral Claude Code hooks. node: built-ins only, and Node 18 safe:
// the `node` that launches these hooks may be older than the one the repo needs.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIN_NODE_MAJOR = 22;

/** The repo root: $CLAUDE_PROJECT_DIR, else the hook input's cwd, else two levels above this file. */
export function repoRoot(input = {}) {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd || resolve(dirname(fileURLToPath(import.meta.url)), '../..');
}

/** True when the module at metaUrl is the script node was started with (not an import). */
export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

/** The hook JSON from stdin; {} when stdin is empty or not JSON. */
export function readInput() {
  try {
    return JSON.parse(readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

/**
 * Major version of the `node` that `npm` would run from PATH, or null if it can't be found.
 * Probes PATH rather than process.versions: the hook itself may be launched by a different node.
 */
export function pathNodeMajor(cwd) {
  const r = spawnSync('node', ['-p', 'process.versions.node'], { cwd, encoding: 'utf8' });
  if (r.error || r.status !== 0) return null;
  const major = Number.parseInt(r.stdout.trim().split('.')[0], 10);
  return Number.isNaN(major) ? null : major;
}

/** Prints one stderr line and returns false when the toolchain is too old; never blocks. */
export function nodeOk(cwd) {
  const major = pathNodeMajor(cwd);
  if (major !== null && major >= MIN_NODE_MAJOR) return true;
  process.stderr.write(
    `corral hooks: Node ≥ ${MIN_NODE_MAJOR} needed for tests/typecheck; run \`nvm use\` (see .nvmrc). Skipping.\n`,
  );
  return false;
}

/**
 * Runs an npm script in cwd and returns its combined output with ANSI colours stripped.
 * When npm itself can't be started (not on PATH), prints one stderr line and reports a skip
 * (ok: true, skipped: true): a missing toolchain is not a test or typecheck failure.
 */
export function runNpm(cwd, script) {
  const r = spawnSync('npm', ['run', '--silent', script], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' },
    maxBuffer: 64 * 1024 * 1024,
  });
  // ENOBUFS means npm ran but printed more than maxBuffer: that's still a real run, not a skip.
  if (r.error && /** @type {NodeJS.ErrnoException} */ (r.error).code !== 'ENOBUFS') {
    process.stderr.write(`corral hooks: could not run npm (${r.error.message}); skipping \`npm run ${script}\`.\n`);
    return { ok: true, skipped: true, output: '' };
  }
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  return { ok: !r.error && r.status === 0, skipped: false, output: r.error ? `${String(r.error)}\n${output}` : output };
}

/** The last n non-empty-trailing lines of text. */
export function tail(text, n) {
  return text.trimEnd().split('\n').slice(-n).join('\n');
}
