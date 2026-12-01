import { afterEach, describe, expect, it } from 'vitest';
import { aheadBehind, changedFiles, listIgnored, showFileAtRef } from '../../../src/git/changes';
import { ignoredSet, isIgnored } from '../../../src/model/worktreesTree';
import { listDir } from '../../../src/views/listDir';
import { addWorktree, defaultWorktreePath } from '../../../src/git/worktrees';
import { cleanupRepos, git, makeRepo, writeIn } from '../../helpers/git';

afterEach(cleanupRepos);

async function setup(): Promise<string> {
  const repo = await makeRepo();
  const wt = defaultWorktreePath(repo, 'feat/c');
  await addWorktree(repo, { path: wt, branch: 'feat/c', base: 'main', existingBranch: false });
  await writeIn(wt, 'committed.txt', 'c\n');
  await git(wt, 'add', '.');
  await git(wt, 'commit', '-q', '-m', 'c');
  await writeIn(wt, 'a.txt', 'changed\n');
  await writeIn(wt, 'untracked.txt', 'u\n');
  return wt;
}

describe('changes', () => {
  it('lists branch and uncommitted changes', async () => {
    const wt = await setup();
    const branch = await changedFiles(wt, { mode: 'branch', base: 'main' });
    const kinds = Object.fromEntries(branch.files.map((f) => [f.path, f.kind]));
    expect(kinds).toEqual({ 'a.txt': 'M', 'committed.txt': 'A', 'untracked.txt': 'U' });

    const unc = await changedFiles(wt, { mode: 'uncommitted', base: 'main' });
    expect(Object.fromEntries(unc.files.map((f) => [f.path, f.kind]))).toEqual({ 'a.txt': 'M', 'untracked.txt': 'U' });
    expect(unc.leftRef).toBe('HEAD');

    expect(await showFileAtRef(wt, branch.leftRef, 'a.txt')).toBe('original\n');
    expect(await showFileAtRef(wt, branch.leftRef, 'untracked.txt')).toBe('');
    expect(await aheadBehind(wt, 'main')).toEqual({ ahead: 1, behind: 0 });
  });

  it('lists ignored paths, collapsing ignored folders', async () => {
    const wt = await setup();
    await writeIn(wt, '.gitignore', 'node_modules/\n.env\n*.log\n');
    await writeIn(wt, '.env', 'x\n');
    await writeIn(wt, 'node_modules/p/index.js', 'x\n');
    await writeIn(wt, 'run 1.log', 'x\n');
    await writeIn(wt, 'src/debug.log', 'x\n');
    await writeIn(wt, 'notes/plan.md', 'x\n');
    expect((await listIgnored(wt)).sort()).toEqual(['.env', 'node_modules/', 'run 1.log', 'src/', 'src/debug.log']);
  });

  it('flags ignored entries from real git output, folder by folder', async () => {
    const wt = await setup();
    await writeIn(wt, '.gitignore', 'node_modules/\n.env\n*.log\n');
    await writeIn(wt, '.env', 'x\n');
    await writeIn(wt, 'node_modules/p/index.js', 'x\n');
    await writeIn(wt, 'src/debug.log', 'x\n');
    await writeIn(wt, 'notes/plan.md', 'x\n');
    const set = ignoredSet(await listIgnored(wt));
    const flags = async (rel: string) =>
      Object.fromEntries((await listDir(wt, rel)).map((e) => [e.relPath, isIgnored(e.relPath, set)]));
    expect(await flags('')).toEqual({
      node_modules: true, notes: false, src: false,
      '.env': true, '.gitignore': false, 'a.txt': false, 'committed.txt': false, 'untracked.txt': false,
    });
    expect(await flags('src')).toEqual({ 'src/debug.log': true });
    expect(await flags('notes')).toEqual({ 'notes/plan.md': false });
    expect(await flags('node_modules')).toEqual({ 'node_modules/p': true });
  });

  it('reports renames', async () => {
    const wt = await setup();
    await git(wt, 'mv', 'committed.txt', 'moved.txt');
    const { files } = await changedFiles(wt, { mode: 'uncommitted', base: 'main' });
    expect(files).toContainEqual({ path: 'moved.txt', kind: 'R', oldPath: 'committed.txt' });
  });

  it('aheadBehind rejects on an unresolvable base but returns zeros for a missing dir', async () => {
    const wt = await setup();
    await expect(aheadBehind(wt, 'no-such-ref')).rejects.toThrow();
    expect(await aheadBehind(wt + '-missing', 'main')).toEqual({ ahead: 0, behind: 0 });
  });
});
