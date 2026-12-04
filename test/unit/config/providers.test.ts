import { describe, it, expect } from 'vitest';
import { BUILTIN_PROVIDERS, buildLaunch, mergeProviders, sanitizeProviders, wrapInLoginShell, type LaunchContext, type Provider } from '../../../src/config/providers';

const claude = BUILTIN_PROVIDERS.find((p) => p.id === 'claude')!;
const codex = BUILTIN_PROVIDERS.find((p) => p.id === 'codex')!;
const ctx: LaunchContext = {
  notifierPath: '/n.sh', stateDir: '/state', corralId: 'u-1', sessionName: 'r-feat',
  resume: false, remoteControl: true, userCodexNotify: null,
};
const plain = (over: Partial<Provider>): Provider => ({
  id: 'x', label: 'x', command: 'x', args: [], newSessionArgs: [], resumeArgs: [], env: {},
  hooks: { type: 'none' }, waitingPatterns: [], ...over,
});

describe('buildLaunch', () => {
  it('injects claude hooks and flags', () => {
    const argv = buildLaunch(claude, ctx);
    expect(argv.filter((_, i) => i !== 2)).toEqual(['claude', '--settings', '--remote-control', 'r-feat', '--session-id', 'u-1']);
    expect(JSON.parse(argv[2])).toEqual({
      hooks: {
        Notification: [{ hooks: [{ type: 'command', command: "'/n.sh' claude needs-attention" }] }],
        Stop: [{ hooks: [{ type: 'command', command: "'/n.sh' claude idle" }] }],
        SessionStart: [{ hooks: [{ type: 'command', command: "'/n.sh' claude session-start" }] }],
        UserPromptSubmit: [{ hooks: [{ type: 'command', command: "'/n.sh' claude working" }] }],
      },
    });
  });
  it('escapes single quotes in the notifier path', () => {
    const argv = buildLaunch(claude, { ...ctx, notifierPath: "/a'b/n.sh" });
    expect(JSON.parse(argv[2]).hooks.Stop[0].hooks[0].command).toBe("'/a'\\''b/n.sh' claude idle");
  });
  it('resumes claude and omits remote control', () => {
    const argv = buildLaunch(claude, { ...ctx, resume: true, remoteControl: false });
    expect(argv.slice(-2)).toEqual(['--resume', 'u-1']);
    expect(argv).not.toContain('--session-id');
    expect(argv).not.toContain('--remote-control');
  });
  it('builds codex notify', () => {
    expect(buildLaunch(codex, ctx)).toEqual(['codex', '-c', 'notify=["/n.sh","codex","0"]']);
    expect(buildLaunch(codex, { ...ctx, userCodexNotify: ['notify-send', 'hi'] })[2])
      .toBe('notify=["/n.sh","codex","2","notify-send","hi"]');
    expect(buildLaunch(codex, { ...ctx, resume: true }).slice(-2)).toEqual(['resume', '--last']);
  });
  it('adds nothing for hooks none', () => {
    expect(buildLaunch(plain({ args: ['-a'] }), ctx)).toEqual(['x', '-a']);
  });
  it('substitutes placeholders in every arg list', () => {
    const p = plain({ args: ['${sessionName}'], newSessionArgs: ['${corralId}'], resumeArgs: ['r-${corralId}'], remoteControlArgs: ['rc-${sessionName}'] });
    expect(buildLaunch(p, ctx)).toEqual(['x', 'r-feat', 'rc-r-feat', 'u-1']);
    expect(buildLaunch(p, { ...ctx, resume: true, remoteControl: false })).toEqual(['x', 'r-feat', 'r-u-1']);
  });
});

describe('mergeProviders', () => {
  it('overrides builtins and appends new ids', () => {
    const merged = mergeProviders(BUILTIN_PROVIDERS, [{ id: 'claude', args: ['--model', 'opus'] }, { id: 'aider', command: 'aider' }, { id: 'bad' }, { command: 'nope' }]);
    expect(merged.find((p) => p.id === 'claude')!.args).toEqual(['--model', 'opus']);
    expect(merged.find((p) => p.id === 'claude')!.command).toBe('claude');
    expect(merged.map((p) => p.id)).toEqual(['claude', 'codex', 'aider']);
    expect(merged[2]).toMatchObject({ command: 'aider', args: [], newSessionArgs: [], resumeArgs: [], env: {}, hooks: { type: 'none' }, waitingPatterns: [] });
  });
});

describe('sanitizeProviders', () => {
  it('drops non-objects and wrong-typed fields', () => {
    const out = sanitizeProviders([
      'x', null, 5, [],
      { id: 'a', command: 'a', args: 'oops', newSessionArgs: ['ok'], env: { A: 1 }, hooks: { type: 'bad' }, waitingPatterns: ['p', 3] },
      { id: 'b', command: 7, env: { A: 'b' }, hooks: { type: 'none' } },
    ]);
    expect(out).toEqual([
      { id: 'a', command: 'a', newSessionArgs: ['ok'] },
      { id: 'b', env: { A: 'b' }, hooks: { type: 'none' } },
    ]);
  });
  it('non-array input -> []', () => {
    expect(sanitizeProviders(undefined)).toEqual([]);
    expect(sanitizeProviders({})).toEqual([]);
  });
});

describe('wrapInLoginShell', () => {
  it('wraps argv', () => {
    expect(wrapInLoginShell(['claude', 'a b'], '/bin/bash')).toEqual(['/bin/bash', '-lc', 'exec "$@"', 'corral', 'claude', 'a b']);
  });
  it('codex has a working pattern matching its busy line, not its idle prompt', () => {
    const codex = BUILTIN_PROVIDERS.find((p) => p.id === 'codex')!;
    const res = (codex.workingPatterns ?? []).map((x) => new RegExp(x));
    expect(res.some((r) => r.test('• Working (12s • esc to interrupt)'))).toBe(true);
    expect(res.some((r) => r.test('› Ask Codex to do anything'))).toBe(false);
  });
  it('sanitizeProviders keeps workingPatterns', () => {
    expect(sanitizeProviders([{ id: 'x', workingPatterns: ['busy'] }])[0].workingPatterns).toEqual(['busy']);
  });
});
