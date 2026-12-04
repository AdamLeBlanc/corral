import { randomUUID } from 'node:crypto';
import { wrapInCgroup } from './cgroupWrap';
import { userShell } from '../env/shell';
import { buildLaunch, wrapInLoginShell, type LaunchContext, type Provider } from '../config/providers';
import { readUserCodexNotify } from '../config/codexNotify';
import type { RegistryEntry } from '../model/types';
import type { Registry } from '../state/registry';
import type { TmuxPane, TmuxSnapshot } from '../tmux/types';
import type { ParsedOption } from '../tmux/defaults';
import { createSessionWithAgentWindow } from '../tmux/defaults';
import { sanitizeSessionName, type TmuxClient } from '../tmux/client';

export interface LaunchRequest {
  provider: Provider;
  repo: string;
  worktree: string;
  branch: string;
  base: string;
  sessionName: string;
  gpu: { mode: 'unset' } | { mode: 'none' } | { mode: 'ids'; ids: number[] };
  extraEnv: Record<string, string>;
  runSetupCommand: boolean;
  /** Shell string for the 'setup' window (from the repo config); used only with runSetupCommand. */
  setupCommand?: string;
}

export interface LauncherDeps {
  tmux: TmuxClient;
  registry: Registry;
  stateDir: string;
  notifierPath: string;
  cgroupScript?: string;
  defaults: ParsedOption[];
  remoteControl: boolean;
  codexConfigPath?: string;
  uuid?: () => string;
  /** Login shell for agent/setup commands; defaults to $SHELL or /bin/sh. */
  shell?: string;
}

const RESTORE_POLL_MS = 200;
const RESTORE_MAX_MS = 5000;
/** A resumed agent that has stayed alive this long is considered healthy. */
const RESTORE_STABLE_MS = 3000;

/** The env that is persisted and re-applied on restore: GPU choice plus the request's own env. */
function userEnv(r: LaunchRequest): Record<string, string> {
  const env: Record<string, string> = {};
  if (r.gpu.mode === 'none') env.CUDA_VISIBLE_DEVICES = '';
  else if (r.gpu.mode === 'ids') env.CUDA_VISIBLE_DEVICES = r.gpu.ids.join(',');
  return { ...env, ...r.extraEnv };
}

function buildEnv(d: LauncherDeps, r: LaunchRequest, corralId: string): Record<string, string> {
  return { CORRAL_ID: corralId, CORRAL_STATE_DIR: d.stateDir, ...r.provider.env, ...userEnv(r) };
}

async function buildAgentArgv(
  d: LauncherDeps, provider: Provider, corralId: string, sessionName: string, resume: boolean,
): Promise<string[]> {
  const ctx: LaunchContext = {
    notifierPath: d.notifierPath,
    stateDir: d.stateDir,
    corralId,
    sessionName,
    resume,
    remoteControl: d.remoteControl,
    userCodexNotify: provider.hooks.type === 'codex-notify' ? await readUserCodexNotify(d.codexConfigPath) : null,
  };
  return wrapInCgroup(d.cgroupScript, corralId, wrapInLoginShell(buildLaunch(provider, ctx), d.shell));
}

async function uniqueSessionName(tmux: TmuxClient, raw: string): Promise<string> {
  const base = sanitizeSessionName(raw);
  const taken = new Set((await tmux.snapshot()).sessions.map((s) => s.name));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }
}

export async function createManagedSession(
  d: LauncherDeps,
  r: LaunchRequest,
  o: { resume?: boolean; id?: string; createdAt?: number } = {},
): Promise<{ sessionId: string; corralId: string }> {
  const corralId = o.id ?? (d.uuid ?? randomUUID)();
  const env = buildEnv(d, r, corralId);
  const name = await uniqueSessionName(d.tmux, r.sessionName);
  const agentCommand = await buildAgentArgv(d, r.provider, corralId, name, o.resume === true);

  const { sessionId } = await createSessionWithAgentWindow(d.tmux, {
    name, cwd: r.worktree, env, agentCommand, defaults: d.defaults,
  });
  try {
    await d.tmux.setTags(sessionId, {
      id: corralId, provider: r.provider.id, worktree: r.worktree, repo: r.repo, branch: r.branch, base: r.base,
      hooks: r.provider.hooks.type,
    });
    const setup = r.setupCommand?.trim();
    if (r.runSetupCommand && setup) {
      await d.tmux.newWindow({
        target: sessionId, cwd: r.worktree, name: 'setup', detached: true,
        command: wrapInCgroup(d.cgroupScript, corralId, [userShell(d.shell), '-lc', setup], { joinOnly: true, wait: true }),
      });
    }
    await d.registry.put({
      id: corralId, sessionName: name, provider: r.provider.id, worktree: r.worktree, repo: r.repo,
      branch: r.branch, base: r.base, env: userEnv(r), createdAt: o.createdAt ?? Date.now(),
    });
  } catch (e) {
    await d.tmux.killSession(sessionId).catch(() => undefined);
    throw e;
  }
  return { sessionId, corralId };
}

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

/**
 * Recreates a session for a registry entry, resuming the agent's conversation. If the resumed agent
 * exits non-zero shortly after launch, its pane is respawned with a fresh (non-resume) launch.
 */
export async function restoreSession(d: LauncherDeps, entry: RegistryEntry, provider: Provider): Promise<string> {
  const live = (await d.tmux.snapshot()).sessions.find((s) => !s.isView && s.tags?.id === entry.id);
  if (live) return live.id;
  const r: LaunchRequest = {
    provider, repo: entry.repo, worktree: entry.worktree, branch: entry.branch, base: entry.base,
    sessionName: entry.sessionName, gpu: { mode: 'unset' }, extraEnv: entry.env, runSetupCommand: false,
  };
  const { sessionId } = await createManagedSession(d, r, { resume: true, id: entry.id, createdAt: entry.createdAt });

  await superviseResume(
    d, provider, { corralId: entry.id, sessionName: entry.sessionName },
    (snap) => snap.panes.find((p) => p.sessionId === sessionId && p.isAgent),
  );
  return sessionId;
}

export interface RelaunchContext {
  corralId: string;
  sessionName: string;
}

/**
 * Watches a just-resumed agent pane. If it dies non-zero within the first seconds, respawns it with a
 * fresh (non-resume) launch. Stops once the pane is stable, gone, or after a few seconds.
 */
async function superviseResume(
  d: LauncherDeps, provider: Provider, ctx: RelaunchContext,
  findPane: (snap: TmuxSnapshot) => TmuxPane | undefined,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < RESTORE_MAX_MS) {
    const snap = await d.tmux.snapshot();
    const pane = findPane(snap);
    if (!pane) return;
    if (pane.dead) {
      if (pane.deadStatus !== 0) {
        const sessionName = snap.sessions.find((s) => s.id === pane.sessionId)?.name ?? ctx.sessionName;
        await d.tmux.respawnPane(pane.id, await buildAgentArgv(d, provider, ctx.corralId, sessionName, false));
      }
      return;
    }
    if (Date.now() - start >= RESTORE_STABLE_MS) return;
    await sleep(RESTORE_POLL_MS);
  }
}

/**
 * Restarts the agent in an existing (typically exited) agent pane, resuming its conversation, with the
 * same fresh-start fallback as restoreSession.
 */
export async function relaunchAgent(d: LauncherDeps, paneId: string, provider: Provider, ctx: RelaunchContext): Promise<void> {
  const snap = await d.tmux.snapshot();
  const sessionName = snap.sessions.find((s) => s.id === snap.panes.find((p) => p.id === paneId)?.sessionId)?.name ?? ctx.sessionName;
  await d.tmux.respawnPane(paneId, await buildAgentArgv(d, provider, ctx.corralId, sessionName, true));
  await superviseResume(d, provider, ctx, (s) => s.panes.find((p) => p.id === paneId));
}
