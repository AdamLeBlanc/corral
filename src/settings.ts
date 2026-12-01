import * as vscode from 'vscode';
import { sanitizeProviders, type Provider } from './config/providers';
import { DEFAULT_TMUX_LINES } from './tmux/defaults';

export interface WorktreeSetup {
  copy: string[];
  link: string[];
  setup: string;
}

export interface Settings {
  tmuxPath: string;
  pollIntervalMs: number;
  stateDir?: string;
  worktreeRoot?: string;
  tmuxDefaults: string[];
  providers: Partial<Provider>[];
  remoteControl: boolean;
  gpuPicker: boolean;
  silenceSeconds: number;
  notify: boolean;
  includeUnrelated: boolean;
  ctrlBPassthrough: boolean;
  worktreeSetup: WorktreeSetup;
}

const SECTION = 'agentTmux';

const strings = (v: unknown, fallback: string[]): string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : fallback;

export function getSettings(resource?: vscode.Uri): Settings {
  const c = vscode.workspace.getConfiguration(SECTION, resource);
  const num = (key: string, def: number, min: number): number => {
    const v = c.get<unknown>(key, def);
    return typeof v === 'number' && Number.isFinite(v) && v >= min ? v : def;
  };
  const setup = c.get<Partial<WorktreeSetup> | null>('worktreeSetup', null);
  return {
    tmuxPath: c.get<string>('tmuxPath', 'tmux') || 'tmux',
    pollIntervalMs: num('pollIntervalMs', 2000, 250),
    stateDir: c.get<string>('stateDir', '') || undefined,
    worktreeRoot: c.get<string>('worktreeRoot', '') || undefined,
    tmuxDefaults: strings(c.get<unknown>('tmuxDefaults'), DEFAULT_TMUX_LINES),
    providers: sanitizeProviders(c.get<unknown>('providers', [])),
    remoteControl: c.get<boolean>('remoteControl', false),
    gpuPicker: c.get<boolean>('gpuPicker', true),
    silenceSeconds: num('attention.silenceSeconds', 20, 0),
    notify: c.get<boolean>('attention.notify', true),
    includeUnrelated: c.get<boolean>('attention.includeUnrelated', false),
    ctrlBPassthrough: c.get<boolean>('ctrlBPassthrough', true),
    worktreeSetup: {
      copy: strings(setup?.copy, []),
      link: strings(setup?.link, []),
      setup: typeof setup?.setup === 'string' ? setup.setup : '',
    },
  };
}

export function onSettingsChanged(cb: (e: vscode.ConfigurationChangeEvent) => void): vscode.Disposable {
  return vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration(SECTION)) cb(e);
  });
}
