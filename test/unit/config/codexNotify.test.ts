import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readUserCodexNotify } from '../../../src/config/codexNotify';

function tmpFile(content: string): string {
  const p = join(mkdtempSync(join(tmpdir(), 'corral-codex-')), 'config.toml');
  writeFileSync(p, content);
  return p;
}

describe('readUserCodexNotify', () => {
  it('reads the notify array', async () => {
    expect(await readUserCodexNotify(tmpFile('notify = ["notify-send", "x"]\n'))).toEqual(['notify-send', 'x']);
  });
  it('returns null without notify', async () => {
    expect(await readUserCodexNotify(tmpFile('model = "o3"\n'))).toBeNull();
  });
  it('returns null for a missing file', async () => {
    expect(await readUserCodexNotify(join(tmpdir(), 'corral-nonexistent-dir', 'c.toml'))).toBeNull();
  });
  it('returns null for invalid TOML', async () => {
    expect(await readUserCodexNotify(tmpFile('notify = [[[ nope'))).toBeNull();
  });
});
