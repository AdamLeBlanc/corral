import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const roots: string[] = [];

/** Runs git in cwd with a hermetic config (no global/system config). */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, {
    cwd,
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  return stdout;
}

/** Writes a file (creating parent dirs) inside a repo or worktree. */
export async function writeIn(root: string, rel: string, content: string): Promise<void> {
  const p = join(root, rel);
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, content);
}

/** Temp repo with one commit on main; path contains a space. Call cleanupRepos() afterwards. */
export async function makeRepo(opts: { name?: string } = {}): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'corral-git-')));
  roots.push(root);
  const repo = join(root, opts.name ?? 'repo dir');
  await mkdir(repo);
  await git(repo, 'init', '-q', '-b', 'main');
  await git(repo, 'config', 'user.email', 'test@example.com');
  await git(repo, 'config', 'user.name', 'Test');
  await git(repo, 'config', 'commit.gpgsign', 'false');
  await writeFile(join(repo, 'a.txt'), 'original\n');
  await git(repo, 'add', '.');
  await git(repo, 'commit', '-q', '-m', 'init');
  return repo;
}

export async function cleanupRepos(): Promise<void> {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
}
