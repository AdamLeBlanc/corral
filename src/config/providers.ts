import { userShell } from '../env/shell';

export type HookType = 'claude-settings' | 'codex-notify' | 'none';

export interface Provider {
  id: string;
  label: string;
  command: string;
  args: string[];
  newSessionArgs: string[];
  resumeArgs: string[];
  remoteControlArgs?: string[];
  env: Record<string, string>;
  hooks: { type: HookType };
  waitingPatterns: string[];
  /** Regexes for the agent's on-screen busy line. When set, they decide working vs idle instead of output silence. */
  workingPatterns?: string[];
  transcript?: { type: string };
}

export const BUILTIN_PROVIDERS: Provider[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude',
    args: [],
    newSessionArgs: ['--session-id', '${corralId}'],
    resumeArgs: ['--resume', '${corralId}'],
    remoteControlArgs: ['--remote-control', '${sessionName}'],
    env: {},
    hooks: { type: 'claude-settings' },
    waitingPatterns: ['Do you want to (proceed|make this edit|create)', '❯\\s*1\\. Yes', 'Yes, I trust this folder'],
  },
  {
    id: 'codex',
    label: 'Codex',
    command: 'codex',
    args: [],
    newSessionArgs: [],
    resumeArgs: ['resume', '--last'],
    env: {},
    hooks: { type: 'codex-notify' },
    waitingPatterns: ['Would you like to (run|make|apply) the following', 'Press enter to confirm or esc to cancel'],
    // Codex has no "working" hook; it shows "• Working (12s • esc to interrupt)" while busy.
    workingPatterns: ['esc to interrupt'],
  },
];

export function mergeProviders(builtins: Provider[], user: Partial<Provider>[]): Provider[] {
  const result = builtins.map((p) => ({ ...p }));
  for (const entry of user) {
    if (!entry.id) continue;
    const idx = result.findIndex((p) => p.id === entry.id);
    if (idx >= 0) {
      result[idx] = { ...result[idx], ...entry } as Provider;
    } else if (entry.command) {
      result.push({
        label: entry.id,
        args: [],
        newSessionArgs: [],
        resumeArgs: [],
        env: {},
        hooks: { type: 'none' },
        waitingPatterns: [],
        ...entry,
      } as Provider);
    }
  }
  return result;
}

const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const HOOK_TYPES: unknown[] = ['claude-settings', 'codex-notify', 'none'];

/** Drops non-object entries and wrong-typed fields, so mergeProviders only sees well-typed data. */
export function sanitizeProviders(raw: unknown): Partial<Provider>[] {
  if (!Array.isArray(raw)) return [];
  const out: Partial<Provider>[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const p: Partial<Provider> = {};
    for (const k of ['id', 'label', 'command'] as const) {
      if (typeof r[k] === 'string') p[k] = r[k];
    }
    for (const k of ['args', 'newSessionArgs', 'resumeArgs', 'remoteControlArgs', 'waitingPatterns', 'workingPatterns'] as const) {
      if (isStrArray(r[k])) p[k] = r[k];
    }
    const env = r.env;
    if (typeof env === 'object' && env !== null && !Array.isArray(env) && Object.values(env).every((v) => typeof v === 'string')) {
      p.env = env as Record<string, string>;
    }
    const hooks = r.hooks as { type?: unknown } | null | undefined;
    if (hooks && typeof hooks === 'object' && HOOK_TYPES.includes(hooks.type)) {
      p.hooks = { type: hooks.type as HookType };
    }
    const transcript = r.transcript as { type?: unknown } | null | undefined;
    if (transcript && typeof transcript === 'object' && typeof transcript.type === 'string') {
      p.transcript = { type: transcript.type };
    }
    out.push(p);
  }
  return out;
}

export interface LaunchContext {
  notifierPath: string;
  stateDir: string;
  corralId: string;
  sessionName: string;
  resume: boolean;
  remoteControl: boolean;
  userCodexNotify: string[] | null;
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function claudeSettings(notifierPath: string): string {
  const hook = (state: string) => [{ hooks: [{ type: 'command', command: `${shellQuote(notifierPath)} claude ${state}` }] }];
  return JSON.stringify({
    hooks: {
      Notification: hook('needs-attention'),
      Stop: hook('idle'),
      SessionStart: hook('session-start'),
      UserPromptSubmit: hook('working'),
    },
  });
}

function codexNotify(notifierPath: string, userNotify: string[] | null): string {
  const user = userNotify ?? [];
  const items = [notifierPath, 'codex', String(user.length), ...user];
  return `notify=[${items.map((s) => JSON.stringify(s)).join(',')}]`;
}

export function buildLaunch(p: Provider, ctx: LaunchContext): string[] {
  const subst = (list: string[]) =>
    list.map((a) => a.split('${sessionName}').join(ctx.sessionName).split('${corralId}').join(ctx.corralId));
  let hookArgs: string[] = [];
  if (p.hooks.type === 'claude-settings') hookArgs = ['--settings', claudeSettings(ctx.notifierPath)];
  else if (p.hooks.type === 'codex-notify') hookArgs = ['-c', codexNotify(ctx.notifierPath, ctx.userCodexNotify)];
  return [
    p.command,
    ...hookArgs,
    ...subst(p.args),
    ...(ctx.remoteControl && p.remoteControlArgs ? subst(p.remoteControlArgs) : []),
    ...subst(ctx.resume ? p.resumeArgs : p.newSessionArgs),
  ];
}

export function wrapInLoginShell(argv: string[], shell?: string): string[] {
  return [userShell(shell), '-lc', 'exec "$@"', 'corral', ...argv];
}
