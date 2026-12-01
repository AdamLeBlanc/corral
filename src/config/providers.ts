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
  transcript?: { type: string };
}

export const BUILTIN_PROVIDERS: Provider[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude',
    args: [],
    newSessionArgs: ['--session-id', '${atmId}'],
    resumeArgs: ['--resume', '${atmId}'],
    remoteControlArgs: ['--remote-control', '${sessionName}'],
    env: {},
    hooks: { type: 'claude-settings' },
    waitingPatterns: ['Do you want to (proceed|make this edit|create)', '❯\\s*1\\. Yes'],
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
    waitingPatterns: ['Allow command\\?', '\\[y/n\\]', 'Approve'],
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

export interface LaunchContext {
  notifierPath: string;
  stateDir: string;
  atmId: string;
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
    list.map((a) => a.split('${sessionName}').join(ctx.sessionName).split('${atmId}').join(ctx.atmId));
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

export function wrapInLoginShell(argv: string[], shell: string = process.env.SHELL || '/bin/sh'): string[] {
  return [shell, '-lc', 'exec "$@"', 'atm', ...argv];
}
