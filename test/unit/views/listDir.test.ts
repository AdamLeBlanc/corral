import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listDir } from '../../../src/views/listDir';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function fixture(gitIsDir: boolean): Promise<string> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'corral-listdir-'));
  dirs.push(base);
  const root = path.join(base, 'wt');
  const target = path.join(base, 'target');
  await mkdir(path.join(root, 'src'), { recursive: true });
  await mkdir(target);
  await writeFile(path.join(target, 'weights.bin'), 'x');
  if (gitIsDir) {
    await mkdir(path.join(root, '.git'));
    await writeFile(path.join(root, '.git', 'HEAD'), 'x');
  } else {
    await writeFile(path.join(root, '.git'), 'gitdir: /elsewhere\n');
  }
  await writeFile(path.join(root, 'b.txt'), 'x');
  await writeFile(path.join(root, 'a.txt'), 'x');
  await writeFile(path.join(root, 'src', 'x.ts'), 'x');
  await symlink(target, path.join(root, 'data'));
  await symlink(path.join(root, 'nowhere'), path.join(root, 'broken'));
  return root;
}

describe('listDir', () => {
  it('lists one folder: folders first, symlinks followed, .git file hidden', async () => {
    const root = await fixture(false);
    expect(await listDir(root, '')).toEqual([
      { name: 'data', relPath: 'data', isDir: true },
      { name: 'src', relPath: 'src', isDir: true },
      { name: 'a.txt', relPath: 'a.txt', isDir: false },
      { name: 'b.txt', relPath: 'b.txt', isDir: false },
      { name: 'broken', relPath: 'broken', isDir: false },
    ]);
    expect(await listDir(root, 'src')).toEqual([{ name: 'x.ts', relPath: 'src/x.ts', isDir: false }]);
    expect(await listDir(root, 'data')).toEqual([{ name: 'weights.bin', relPath: 'data/weights.bin', isDir: false }]);
    await expect(listDir(root, 'missing')).rejects.toThrow();
  });

  it('hides a .git folder too', async () => {
    const root = await fixture(true);
    expect((await listDir(root, '')).map((e) => e.name)).not.toContain('.git');
  });
});
