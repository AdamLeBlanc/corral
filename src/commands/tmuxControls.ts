import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { BUILTIN_PROVIDERS, mergeProviders } from '../config/providers';
import { currentBranch, defaultBranch, repoRootOf } from '../git/worktrees';
import type { SessionsNode } from '../model/sessionsTree';
import type { RegistryEntry, SessionView, WindowView } from '../model/types';
import type { Services } from '../services/services';
import { newShellCommand } from '../services/cgroupWrap';
import { userShell } from '../env/shell';
import { sanitizeSessionName } from '../tmux/client';
import type { TmuxPane } from '../tmux/types';
import { adoptAgentPaneId, canAdopt, canPin, canUnpin, resolveCwdForNewShell, windowHasAgent } from './targets';

type Node = SessionsNode | undefined;

interface Pick<T> {
  label: string;
  description?: string;
  value: T;
}

async function pick<T>(items: Array<Pick<T>>, placeHolder: string): Promise<T | undefined> {
  const chosen = await vscode.window.showQuickPick(items, { placeHolder });
  return chosen?.value;
}

/** Session from the node, else the focused tmux terminal's session, else a quick pick. */
export async function resolveSession(sv: Services, node: Node, filter: (s: SessionView) => boolean = () => true): Promise<SessionView | undefined> {
  if (node && (node.kind === 'session' || node.kind === 'window' || node.kind === 'pane')) {
    if (filter(node.s)) return node.s;
    void vscode.window.showInformationMessage(`That command does not apply to ${node.s.session.name}`);
    return undefined;
  }
  const sessions = sv.refresher.current.sessions.filter((s) => !s.session.isView && filter(s));
  const focused = sv.terminals.focusedSessionId();
  const hit = focused ? sessions.find((s) => s.session.id === focused) : undefined;
  if (hit) return hit;
  return pick(sessions.map((s) => ({ label: s.session.name, description: s.session.path, value: s })), 'Select tmux session');
}

async function resolveWindow(sv: Services, node: Node): Promise<{ s: SessionView; w: WindowView } | undefined> {
  if (node && (node.kind === 'window' || node.kind === 'pane')) return { s: node.s, w: node.w };
  const s = await resolveSession(sv, node);
  if (!s) return undefined;
  const w = await pick(
    [...s.windows].sort((a, b) => a.index - b.index).map((w) => ({ label: `${w.index}: ${w.name}`, value: w })),
    'Select window',
  );
  return w && { s, w };
}

async function resolvePane(sv: Services, node: Node): Promise<{ s: SessionView; w: WindowView; p: TmuxPane } | undefined> {
  if (node?.kind === 'pane') return { s: node.s, w: node.w, p: node.p };
  const s = await resolveSession(sv, node);
  if (!s) return undefined;
  const items = s.windows.flatMap((w) =>
    w.panes.map((p) => ({ label: `${w.index}.${p.index} ${p.currentCommand}`, description: `${w.name}${p.isAgent ? ' (agent)' : ''}`, value: { w, p } })),
  );
  const chosen = await pick(items, 'Select pane');
  return chosen && { s, ...chosen };
}

/** Split target: the pane itself, else the window's active pane, else the session's agent pane. */
async function resolveSplitTarget(sv: Services, node: Node): Promise<{ s: SessionView; paneId: string } | undefined> {
  if (node?.kind === 'pane') return { s: node.s, paneId: node.p.id };
  if (node?.kind === 'window') {
    const p = node.w.panes.find((x) => x.active) ?? node.w.panes[0];
    return p ? { s: node.s, paneId: p.id } : undefined;
  }
  const s = await resolveSession(sv, node);
  if (!s) return undefined;
  const paneId = s.agentPaneId ?? s.windows.flatMap((w) => w.panes).find((p) => p.active)?.id;
  return paneId ? { s, paneId } : undefined;
}

export async function confirmKill(message: string): Promise<boolean> {
  return (await vscode.window.showWarningMessage(message, { modal: true }, 'Kill')) === 'Kill';
}

async function adoptSession(sv: Services, s: SessionView): Promise<void> {
  const agentPaneId = adoptAgentPaneId(s);
  if (!agentPaneId) {
    void vscode.window.showInformationMessage(`${s.session.name} has no pane to adopt as the agent pane.`);
    return;
  }
  const providers = mergeProviders(BUILTIN_PROVIDERS, sv.settings().providers);
  const provider = await pick(providers.map((p) => ({ label: p.label, description: p.id, value: p.id })), 'Provider running in this session');
  if (!provider) return;

  const choices = new Map<string, Pick<string>>();
  choices.set(s.session.path, { label: s.session.path, description: 'session path', value: s.session.path });
  for (const repo of sv.refresher.current.repos) {
    for (const wt of repo.worktrees) {
      if (!choices.has(wt.worktree.path)) {
        choices.set(wt.worktree.path, { label: wt.worktree.path, description: wt.worktree.branch ?? 'detached', value: wt.worktree.path });
      }
    }
  }
  const worktree = await pick([...choices.values()], 'Worktree for this session');
  if (!worktree) return;

  const repo = (await repoRootOf(worktree)) ?? worktree;
  const entry: RegistryEntry = {
    id: randomUUID(),
    sessionName: s.session.name,
    provider,
    worktree,
    repo,
    branch: (await currentBranch(worktree)) ?? '',
    base: await defaultBranch(repo).catch(() => 'HEAD'),
    env: {},
    createdAt: Date.now(),
  };
  // Mark the agent pane, then tag: if either fails, no orphan registry entry is left behind.
  await sv.tmux.setOption({ scope: 'pane', target: agentPaneId, name: '@corral_agent', value: '1' });
  await sv.tmux.setTags(s.session.id, {
    id: entry.id, provider: entry.provider, worktree: entry.worktree, repo: entry.repo, branch: entry.branch, base: entry.base,
  });
  await sv.registry.put(entry);
}

/** Registers the tmux control commands. Every command ends with refresher.refreshNow(). */
export function registerTmuxControls(sv: Services): vscode.Disposable[] {
  const { tmux, terminals, refresher, registry } = sv;

  const reg = (id: string, fn: (node: Node) => Promise<void>): vscode.Disposable =>
    vscode.commands.registerCommand(id, async (node?: SessionsNode) => {
      try {
        await fn(node);
      } catch (e) {
        void vscode.window.showErrorMessage(`Corral: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        await refresher.refreshNow().catch(() => undefined);
      }
    });

  /**
   * Joins the session's cgroup when delegation works and the session's agent runs in a scope. Waits for the
   * activation probe; the scope is read at call time (any launch records or clears it).
   */
  const shellCmd = async (s: SessionView): Promise<string[] | undefined> => {
    const script = await sv.cgroupScript;
    if (!script || !s.session.tags?.id) return undefined;
    const parent = await tmux.getOption('session', s.session.id, '@corral_cgroup_parent').catch(() => null);
    return newShellCommand(script, s.session.tags.id, parent, userShell());
  };

  const split = (direction: 'horizontal' | 'vertical') => async (node: Node): Promise<void> => {
    const t = await resolveSplitTarget(sv, node);
    if (t) await tmux.splitPane({ target: t.paneId, direction, cwd: resolveCwdForNewShell(t.s), command: await shellCmd(t.s) });
  };

  return [
    reg('corral.renameSession', async (node) => {
      const s = await resolveSession(sv, node);
      if (!s) return;
      const input = await vscode.window.showInputBox({ prompt: 'Rename tmux session', value: s.session.name, validateInput: (v) => (sanitizeSessionName(v) ? undefined : 'Name required') });
      const name = input === undefined ? '' : sanitizeSessionName(input);
      if (!name || name === s.session.name) return;
      await tmux.renameSession(s.session.id, name);
      const tags = s.session.tags;
      const entry = tags && (await registry.get(tags.id));
      if (entry) await registry.put({ ...entry, sessionName: name });
      if (s.pinned) {
        await refresher.unpin(s.session.name);
        await refresher.pin(name);
      }
    }),
    reg('corral.renameWindow', async (node) => {
      const t = await resolveWindow(sv, node);
      if (!t) return;
      const name = await vscode.window.showInputBox({ prompt: 'Rename tmux window', value: t.w.name, validateInput: (v) => (v.trim() ? undefined : 'Name required') });
      if (name?.trim()) await tmux.renameWindow(t.w.id, name.trim());
    }),
    reg('corral.newWindow', async (node) => {
      const s = await resolveSession(sv, node);
      if (s) await tmux.newWindow({ target: s.session.id, cwd: resolveCwdForNewShell(s), command: await shellCmd(s) });
    }),
    reg('corral.newWindowInTerminal', async (node) => {
      const s = await resolveSession(sv, node);
      if (!s) return;
      const windowId = await tmux.newWindow({ target: s.session.id, cwd: resolveCwdForNewShell(s), command: await shellCmd(s), detached: true });
      await terminals.openWindowInOwnTerminal(s.session, windowId);
    }),
    reg('corral.openWindowInTerminal', async (node) => {
      const t = await resolveWindow(sv, node);
      if (t) await terminals.openWindowInOwnTerminal(t.s.session, t.w.id);
    }),
    reg('corral.selectWindow', async (node) => {
      const t = await resolveWindow(sv, node);
      if (t) await tmux.selectWindow(t.w.id);
    }),
    reg('corral.killWindow', async (node) => {
      const t = await resolveWindow(sv, node);
      if (!t) return;
      if (windowHasAgent(t.s, t.w)) {
        void vscode.window.showWarningMessage('Use Kill Session to stop the agent');
        return;
      }
      if ((await confirmKill(`Kill window "${t.w.name}" in ${t.s.session.name}?`))) await tmux.killWindow(t.w.id);
    }),
    reg('corral.splitHorizontal', split('horizontal')),
    reg('corral.splitVertical', split('vertical')),
    reg('corral.selectPane', async (node) => {
      const t = await resolvePane(sv, node);
      if (!t) return;
      await tmux.selectWindow(t.w.id);
      await tmux.selectPane(t.p.id);
    }),
    reg('corral.zoomPane', async (node) => {
      const t = await resolvePane(sv, node);
      if (t) await tmux.toggleZoom(t.p.id);
    }),
    reg('corral.killPane', async (node) => {
      const t = await resolvePane(sv, node);
      if (!t) return;
      if (t.p.isAgent || t.p.id === t.s.agentPaneId) {
        void vscode.window.showWarningMessage('Use Kill Session to stop the agent');
        return;
      }
      if (await confirmKill(`Kill pane ${t.p.id} (${t.p.currentCommand})?`)) await tmux.killPane(t.p.id);
    }),
    reg('corral.shellBesideAgent', async (node) => {
      const s = await resolveSession(sv, node, (x) => x.agentPaneId !== null);
      if (!s) return;
      if (!s.agentPaneId) {
        void vscode.window.showWarningMessage('This session has no agent pane');
        return;
      }
      await tmux.splitPane({ target: s.agentPaneId, direction: 'horizontal', cwd: resolveCwdForNewShell(s), command: await shellCmd(s) });
      terminals.openSession(s.session);
    }),
    reg('corral.adoptSession', async (node) => {
      const s = await resolveSession(sv, node, canAdopt);
      if (!s) return;
      if (s.managed) {
        void vscode.window.showInformationMessage(`${s.session.name} is already managed`);
        return;
      }
      await adoptSession(sv, s);
    }),
    reg('corral.pinSession', async (node) => {
      const s = await resolveSession(sv, node, canPin);
      if (s) await refresher.pin(s.session.name);
    }),
    reg('corral.unpinSession', async (node) => {
      const s = await resolveSession(sv, node, canUnpin);
      if (s) await refresher.unpin(s.session.name);
    }),
  ];
}

