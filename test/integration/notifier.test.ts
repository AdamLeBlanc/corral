import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installNotifier } from '../../src/state/notifierInstall';
import { StatusStore } from '../../src/state/status';

const script = path.resolve('resources/notifier.sh');
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'corral-notifier-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[], input = '', env: Record<string, string> = { CORRAL_ID: 't1', CORRAL_STATE_DIR: dir }) {
  return spawnSync('sh', [script, ...args], { input, env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' });
}

describe('notifier.sh', () => {
  it('claude needs-attention writes a status record', async () => {
    const r = run(['claude', 'needs-attention'], '{}');
    expect(r.status).toBe(0);
    const rec = await new StatusStore(dir).read('t1');
    expect(rec?.status).toBe('needs-attention');
    expect(rec?.provider).toBe('claude');
    expect(rec?.source).toBe('hook');
    expect(Math.abs(Date.now() - (rec?.ts ?? 0))).toBeLessThan(5000);
  });

  describe('inbox', () => {
    const base = { CORRAL_ID: 't1', CORRAL_STATE_DIR: '' };
    const envWith = (extra: Record<string, string>) => ({ ...base, CORRAL_STATE_DIR: dir, ...extra });
    const sock = { CLAUDE_CODE_MESSAGING_SOCKET: '/run/x.sock', CLAUDE_CODE_MESSAGING_TOKEN: 'tok' };

    it('claude hooks write the inbox', () => {
      run(['claude', 'working'], '{}', envWith(sock));
      const f = path.join(dir, 'inbox', 't1.json');
      const rec = JSON.parse(readFileSync(f, 'utf8'));
      expect(rec.socket).toBe('/run/x.sock');
      expect(rec.token).toBe('tok');
      expect(Math.abs(Date.now() - rec.ts)).toBeLessThan(5000);
      expect(statSync(f).mode & 0o777).toBe(0o600);
    });
    it('session-start writes the inbox but no status', async () => {
      const r = run(['claude', 'session-start'], '{}', envWith(sock));
      expect(r.status).toBe(0);
      expect(existsSync(path.join(dir, 'inbox', 't1.json'))).toBe(true);
      expect(await new StatusStore(dir).read('t1')).toBeNull();
    });
    it('no inbox without the socket env', () => {
      run(['claude', 'working'], '{}', envWith({}));
      expect(existsSync(path.join(dir, 'inbox'))).toBe(false);
    });
    it('codex writes no inbox', () => {
      run(['codex', '0', '{"type":"agent-turn-complete"}'], '', envWith(sock));
      expect(existsSync(path.join(dir, 'inbox'))).toBe(false);
    });
    it('skips the inbox when values would break JSON', async () => {
      run(['claude', 'working'], '{}', envWith({ ...sock, CLAUDE_CODE_MESSAGING_TOKEN: 'a"b' }));
      expect(existsSync(path.join(dir, 'inbox', 't1.json'))).toBe(false);
      expect((await new StatusStore(dir).read('t1'))?.status).toBe('working');
    });
  });

  it('codex agent-turn-complete writes idle', async () => {
    const r = run(['codex', '0', '{"type":"agent-turn-complete"}']);
    expect(r.status).toBe(0);
    expect((await new StatusStore(dir).read('t1'))?.status).toBe('idle');
  });

  it('codex chains the user command with the payload as last arg', async () => {
    const out = path.join(dir, 'user.out');
    const payload = '{"type":"agent-turn-complete"}';
    const r = run(['codex', '2', 'sh', '-c', `echo "$0" > ${out}`, payload]);
    expect(r.status).toBe(0);
    expect((await new StatusStore(dir).read('t1'))?.status).toBe('idle');
    expect(readFileSync(out, 'utf8')).toContain(payload);
  });

  it('codex ignores other events but still chains', async () => {
    const out = path.join(dir, 'user.out');
    run(['codex', '2', 'sh', '-c', `echo "$0" > ${out}`, '{"type":"other"}']);
    expect(await new StatusStore(dir).read('t1')).toBeNull();
    expect(readFileSync(out, 'utf8')).toContain('other');
  });

  it('exits 0 and writes nothing without CORRAL_ID', () => {
    const r = run(['claude', 'working'], '{}', { CORRAL_STATE_DIR: dir });
    expect(r.status).toBe(0);
    expect(existsSync(path.join(dir, 'status'))).toBe(false);
  });

  it('ignores idle_prompt notifications', () => {
    const r = run(['claude', 'needs-attention'], '{"notification_type":"idle_prompt"}');
    expect(r.status).toBe(0);
    expect(existsSync(path.join(dir, 'status', 't1.json'))).toBe(false);
  });
});

describe('installNotifier', () => {
  it('installs 755, skips identical content, overwrites changed content', async () => {
    const bundled = path.join(dir, 'bundled.sh');
    const state = path.join(dir, 'state');
    writeFileSync(bundled, '#!/bin/sh\necho one\n');
    const target = await installNotifier(bundled, state);
    expect(target).toBe(path.join(state, 'bin', 'notifier.sh'));
    expect(statSync(target).mode & 0o777).toBe(0o755);

    const old = new Date(Date.now() - 60_000);
    utimesSync(target, old, old);
    const mtime = statSync(target).mtimeMs;
    await installNotifier(bundled, state);
    expect(statSync(target).mtimeMs).toBe(mtime);

    writeFileSync(bundled, '#!/bin/sh\necho two\n');
    await installNotifier(bundled, state);
    expect(readFileSync(target, 'utf8')).toContain('two');
    expect(statSync(target).mode & 0o777).toBe(0o755);
  });
});
