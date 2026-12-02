import { readFile, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitError, runGit } from '../../../src/git/exec';
import { cleanupRepos, makeRepo, writeIn } from '../../helpers/git';

beforeEach(() => {
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_OPTIONAL_LOCKS', '1');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await cleanupRepos();
});

describe('runGit', () => {
  it.each([false, true])('status leaves the index unchanged (explicit env: %s)', async (explicitEnv) => {
    const repo = await makeRepo();
    // Change only the stat cache: ordinary git status would refresh the index.
    await utimes(join(repo, 'a.txt'), new Date('2000-01-01'), new Date('2000-01-01'));
    const index = join(repo, '.git', 'index');
    const before = await readFile(index);
    const env = explicitEnv ? { ...process.env, GIT_OPTIONAL_LOCKS: '1' } : undefined;

    expect(await runGit(repo, ['status', '--porcelain'], { env })).toBe('');
    expect((await readFile(index)).equals(before)).toBe(true);
    expect(process.env.GIT_OPTIONAL_LOCKS).toBe('1');
    if (env) expect(env.GIT_OPTIONAL_LOCKS).toBe('1');
  });

  it('preserves inherited and caller-supplied environment values', async () => {
    const repo = await makeRepo();
    vi.stubEnv('GIT_EDITOR', 'parent-editor');
    expect((await runGit(repo, ['var', 'GIT_EDITOR'])).trim()).toBe('parent-editor');

    const env = { ...process.env, GIT_EDITOR: 'caller-editor' };
    expect((await runGit(repo, ['var', 'GIT_EDITOR'], { env })).trim()).toBe('caller-editor');
    expect(process.env.GIT_EDITOR).toBe('parent-editor');
  });

  it('still writes the index and respects required index locks', async () => {
    const repo = await makeRepo();
    await writeIn(repo, 'new.txt', 'new\n');
    await runGit(repo, ['add', 'new.txt']);
    expect(await runGit(repo, ['diff', '--cached', '--name-only'])).toBe('new.txt\n');

    await writeFile(join(repo, '.git', 'index.lock'), 'held by another process');
    await writeIn(repo, 'a.txt', 'changed\n');
    await expect(runGit(repo, ['add', 'a.txt'])).rejects.toThrow(GitError);
    expect(await readFile(join(repo, '.git', 'index.lock'), 'utf8')).toBe('held by another process');
  });
});
