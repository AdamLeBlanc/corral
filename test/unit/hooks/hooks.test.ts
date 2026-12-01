import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isGenerated } from '../../../.claude/hooks/block-generated.mjs';
import { shouldRun } from '../../../.claude/hooks/test-on-stop.mjs';

const root = resolve(__dirname, '../../..');

describe('block-generated hook', () => {
  it.each(['dist/extension.js', './dist/x.js', join(root, 'dist/x.js'), 'corral-0.1.0.vsix', 'node_modules/a/b.js'])(
    'blocks %s',
    (p) => expect(isGenerated(p, root)).toBe(true),
  );

  it.each(['src/distance.ts', 'docs/dist-notes.md', 'src/dist.ts', 'test/fixtures/vsix.txt'])('allows %s', (p) =>
    expect(isGenerated(p, root)).toBe(false),
  );

  it('exits 2 with a build hint when run as a hook', () => {
    const { CLAUDE_PROJECT_DIR: _, ...env } = process.env;
    const r = spawnSync(process.execPath, [join(root, '.claude/hooks/block-generated.mjs')], {
      input: JSON.stringify({ tool_input: { file_path: 'dist/extension.js' }, cwd: root }),
      encoding: 'utf8',
      env,
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('npm run build');
  });

  it('exits 0 for a source file', () => {
    const r = spawnSync(process.execPath, [join(root, '.claude/hooks/block-generated.mjs')], {
      input: JSON.stringify({ tool_input: { file_path: join(root, 'src/extension.ts') }, cwd: root }),
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
  });
});

describe('test-on-stop hook', () => {
  it('never runs when the stop hook is already active', () => {
    expect(shouldRun({ stop_hook_active: true }, ['src/a.ts'])).toBe(false);
  });
  it('skips when only docs changed', () => expect(shouldRun({}, ['README.md'])).toBe(false));
  it('runs when src or test changed', () => {
    expect(shouldRun({}, ['test/unit/x.test.ts'])).toBe(true);
    expect(shouldRun({}, ['docs/a.md', 'src/extension.ts'])).toBe(true);
  });
});

describe('npm missing from PATH', () => {
  it('typecheck hook skips with one stderr line and exits 0 when node is on PATH but npm is not', () => {
    const bin = mkdtempSync(join(tmpdir(), 'corral-hooks-'));
    try {
      symlinkSync(process.execPath, join(bin, 'node'));
      const r = spawnSync(process.execPath, [join(root, '.claude/hooks/typecheck-on-edit.mjs')], {
        input: JSON.stringify({ tool_input: { file_path: join(root, 'src/extension.ts') }, cwd: root }),
        encoding: 'utf8',
        env: { PATH: bin, CLAUDE_PROJECT_DIR: root },
      });
      expect(r.status).toBe(0);
      expect(r.stderr).toContain('could not run npm');
      expect(r.stderr.trim().split('\n')).toHaveLength(1);
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });
});
