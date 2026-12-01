import { lstat, mkdir, symlink, mkdtemp, readFile, readlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runWorktreeSetup, setupCommandArgv } from '../../../src/worktree/setup';
import { cleanupRepos, makeRepo, writeIn } from '../../helpers/git';

afterEach(cleanupRepos);

describe('runWorktreeSetup', () => {
  it('copies matching files and symlinks dirs; skips existing', async () => {
    const main = await makeRepo();
    await writeIn(main, '.env', 'A=1');
    await writeIn(main, '.env.local', 'B=2');
    await writeIn(main, 'data/x.bin', 'x');
    const target = await mkdtemp(join(tmpdir(), 'corral-wt-'));
    const cfg = { copy: ['.env*'], link: ['data'], setup: '', env: {} };
    const r = await runWorktreeSetup(main, target, cfg);
    expect(r.copied.sort()).toEqual(['.env', '.env.local']);
    expect(await readFile(join(target, '.env.local'), 'utf8')).toBe('B=2');
    expect((await lstat(join(target, 'data'))).isSymbolicLink()).toBe(true);
    expect(await readlink(join(target, 'data'))).toBe(join(main, 'data'));
    expect(r.linked).toEqual(['data']);

    const again = await runWorktreeSetup(main, target, cfg);
    expect(again.copied).toEqual([]);
    expect(again.skipped).toContain('data');
  });

  it('skips link when path exists in the new worktree', async () => {
    const main = await makeRepo();
    await writeIn(main, 'data/x', 'x');
    const target = await mkdtemp(join(tmpdir(), 'corral-wt-'));
    await mkdir(join(target, 'data'));
    const r = await runWorktreeSetup(main, target, { copy: [], link: ['data'], setup: '', env: {} });
    expect(r).toEqual({ copied: [], linked: [], skipped: ['data'] });
  });
});

describe('trailing separators and per-entry errors', () => {
  it("links 'data/' as data (trailing slash stripped)", async () => {
    const main = await makeRepo();
    await writeIn(main, 'data/x.bin', 'x');
    const target = await mkdtemp(join(tmpdir(), 'corral-wt-'));
    const r = await runWorktreeSetup(main, target, { copy: [], link: ['data/'], setup: '', env: {} });
    expect(r).toEqual({ copied: [], linked: ['data'], skipped: [] });
    expect(await readlink(join(target, 'data'))).toBe(join(main, 'data'));
  });

  it('records a failing entry in skipped and carries on with the rest', async () => {
    const main = await makeRepo();
    await writeIn(main, 'a/inner', 'x');
    await writeIn(main, 'b/inner', 'y');
    const target = await mkdtemp(join(tmpdir(), 'corral-wt-'));
    await writeIn(target, 'a', 'a plain file where a directory is needed');
    const r = await runWorktreeSetup(main, target, { copy: [], link: ['a/inner', 'b'], setup: '', env: {} });
    expect(r.linked).toEqual(['b']);
    expect(r.skipped).toHaveLength(1);
    expect(r.skipped[0]).toMatch(/^a\/inner \(.+\)$/);
  });
});

describe('copy symlinks', () => {
  it('does not follow symlinked directories', async () => {
    const main = await makeRepo();
    const outside = await mkdtemp(join(tmpdir(), 'corral-out-'));
    await writeIn(outside, 'secret.env', 's');
    await symlink(outside, join(main, 'linked'));
    const target = await mkdtemp(join(tmpdir(), 'corral-wt-'));
    const r = await runWorktreeSetup(main, target, { copy: ['**/*.env'], link: [], setup: '', env: {} });
    expect(r.copied).toEqual([]);
  });
});

describe('setupCommandArgv', () => {
  it('null when empty, login-shell argv otherwise', () => {
    expect(setupCommandArgv({ copy: [], link: [], setup: '', env: {} })).toBeNull();
    expect(setupCommandArgv({ copy: [], link: [], setup: 'echo hi', env: {} }, '/bin/sh')).toEqual(['/bin/sh', '-lc', 'echo hi']);
  });
});
