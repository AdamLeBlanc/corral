import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findOldNames } from '../helpers/oldNames';

const root = resolve(__dirname, '../..');
const EXCLUDED = new Set([
  join(root, 'test/helpers/oldNames.ts'),
  join(root, 'test/unit/naming.test.ts'),
]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

describe('naming', () => {
  it('no old identifiers remain', () => {
    const files = [
      ...['src', 'resources', 'test'].flatMap((d) => walk(join(root, d))),
      join(root, 'package.json'),
      join(root, 'esbuild.mjs'),
    ].filter((f) => !EXCLUDED.has(f));
    expect(findOldNames(files)).toEqual([]);
  });

  it('the scanner catches Atm-prefixed type names, case-sensitively', () => {
    const dir = mkdtempSync(join(tmpdir(), 'corral-names-'));
    try {
      const file = join(dir, 'x.ts');
      writeFileSync(file, 'let a: AtmTags;\nconst atmosphere = 1;\nconst Atmosphere = 2;\n');
      expect(findOldNames([file])).toEqual([`${file}:1: let a: AtmTags;`]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('every corral.* context key in a when clause is set in src', () => {
    const whens: string[] = [];
    const collect = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(collect);
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          if (k === 'when' && typeof x === 'string') whens.push(x);
          else collect(x);
        }
      }
    };
    collect(pkg.contributes);
    const views = new Set(['corral.sessions', 'corral.worktrees']);
    const keys = new Set<string>();
    for (const w of whens) {
      for (const m of w.matchAll(/(?<![\w.])corral\.\w+/g)) {
        if (!views.has(m[0])) keys.add(m[0]);
      }
    }
    expect(keys.size).toBeGreaterThan(0);
    const src = walk(join(root, 'src')).map((f) => readFileSync(f, 'utf8')).join('\n');
    for (const k of keys) expect(src, k).toContain(`setContext', '${k}'`);
  });

  it('manifest identity', () => {
    expect(pkg.name).toBe('corral');
    expect(pkg.displayName).toBe('Corral');
    // Loose on purpose: swapping the publisher or bumping the version must not need a test edit.
    expect(pkg.publisher).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.contributes.viewsContainers.activitybar[0].id).toBe('corral');
  });
});
