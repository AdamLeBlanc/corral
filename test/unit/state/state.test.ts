import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RegistryEntry } from '../../../src/model/types';
import { inboxFile, resolveStateDir, statusFile } from '../../../src/state/paths';
import { Registry } from '../../../src/state/registry';
import { StatusStore } from '../../../src/state/status';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'corral-state-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('resolveStateDir', () => {
  it('uses XDG_STATE_HOME', () => {
    expect(resolveStateDir(undefined, { XDG_STATE_HOME: '/x', HOME: '/h' })).toBe('/x/corral');
  });
  it('falls back to ~/.local/state', () => {
    expect(resolveStateDir(undefined, { HOME: '/h' })).toBe('/h/.local/state/corral');
  });
  it('prefers the setting', () => {
    expect(resolveStateDir('/s', { HOME: '/h' })).toBe('/s');
  });
});

describe('inboxFile', () => {
  it('lives under inbox/', () => {
    expect(inboxFile('/s', 'a')).toBe('/s/inbox/a.json');
  });
  it('StatusStore.remove deletes the inbox file', async () => {
    mkdirSync(path.join(dir, 'inbox'), { recursive: true });
    writeFileSync(inboxFile(dir, 'a'), '{}');
    await new StatusStore(dir).remove('a');
    expect(existsSync(inboxFile(dir, 'a'))).toBe(false);
  });
});

describe('Registry', () => {
  const entry = (id: string): RegistryEntry => ({
    id,
    sessionName: 's-' + id,
    provider: 'claude',
    worktree: '/w',
    repo: '/r',
    branch: 'b',
    base: 'main',
    env: { A: '1' },
    createdAt: 1,
  });
  it('round-trips put/get/list/remove', async () => {
    const r = new Registry(dir);
    expect(await r.get('a')).toBeNull();
    expect(await r.list()).toEqual([]);
    await r.put(entry('a'));
    await r.put(entry('b'));
    expect(await r.get('a')).toEqual(entry('a'));
    expect((await r.list()).map((e) => e.id).sort()).toEqual(['a', 'b']);
    await r.remove('a');
    expect(await r.get('a')).toBeNull();
    expect((await r.list()).map((e) => e.id)).toEqual(['b']);
  });
});

describe('StatusStore', () => {
  it('ack then readAck returns the ts; missing is null', async () => {
    const s = new StatusStore(dir);
    expect(await s.readAck('a')).toBeNull();
    await s.ack('a', 1234);
    expect(await s.readAck('a')).toBe(1234);
  });
  it('returns null for missing and truncated status files', async () => {
    const s = new StatusStore(dir);
    expect(await s.read('a')).toBeNull();
    mkdirSync(path.join(dir, 'status'), { recursive: true });
    writeFileSync(statusFile(dir, 'a'), '{"status":"idl');
    expect(await s.read('a')).toBeNull();
  });
  it('listIds de-duplicates json and ack ids', async () => {
    const s = new StatusStore(dir);
    expect(await s.listIds()).toEqual([]);
    mkdirSync(path.join(dir, 'status'), { recursive: true });
    writeFileSync(statusFile(dir, 'a'), '{}');
    await s.ack('a');
    await s.ack('b');
    expect((await s.listIds()).sort()).toEqual(['a', 'b']);
    await s.remove('a');
    expect(await s.listIds()).toEqual(['b']);
  });
  it('listIds includes ids that only have an inbox file, not its temp files', async () => {
    const s = new StatusStore(dir);
    mkdirSync(path.join(dir, 'inbox'), { recursive: true });
    writeFileSync(inboxFile(dir, 'c'), '{}');
    writeFileSync(`${inboxFile(dir, 'd')}.tmp.123`, '{}');
    expect(await s.listIds()).toEqual(['c']);
    await s.ack('a');
    expect((await s.listIds()).sort()).toEqual(['a', 'c']);
    await s.remove('c');
    expect(await s.listIds()).toEqual(['a']);
  });
});
