import * as vscode from 'vscode';
import { BUILTIN_PROVIDERS, mergeProviders, type Provider } from '../config/providers';
import type { SessionsNode } from '../model/sessionsTree';
import type { WorktreesNode } from '../model/worktreesTree';
import type { RegistryEntry } from '../model/types';
import { launcherDeps } from '../services/launcherDeps';
import type { Services } from '../services/services';
import { relaunchAgent, restoreSession } from '../services/sessionLauncher';
import type { SessionsView } from '../views/sessionsView';

type Arg = SessionsNode | WorktreesNode | undefined;

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function findProvider(sv: Services, id: string): Provider | undefined {
  return mergeProviders(BUILTIN_PROVIDERS, sv.settings().providers).find((p) => p.id === id);
}

const notConfigured = (id: string): string => `Provider '${id}' is not configured`;

/** Registry entries a node stands for: a restorable entry, or the restorable entries of a worktree. */
function entriesOf(sv: Services, arg: Arg): RegistryEntry[] {
  if (arg?.kind === 'restorableEntry') return [arg.e];
  if (arg?.kind === 'worktree') {
    const { restorable } = sv.refresher.current;
    return restorable.filter((e) => e.repo === arg.w.repo && e.worktree === arg.w.worktree.path);
  }
  return [];
}

async function restoreOne(sv: Services, entry: RegistryEntry, open: boolean): Promise<void> {
  const provider = findProvider(sv, entry.provider);
  if (!provider) throw new Error(notConfigured(entry.provider));
  const sessionId = await restoreSession(await launcherDeps(sv), entry, provider);
  if (open) {
    const s = (await sv.tmux.snapshot()).sessions.find((x) => x.id === sessionId);
    if (s) sv.terminals.openSession(s);
  }
}

async function restoreCommand(sv: Services, arg: Arg): Promise<void> {
  const entries = entriesOf(sv, arg);
  if (entries.length === 0) {
    void vscode.window.showInformationMessage('Select a restorable session or worktree.');
    return;
  }
  for (const [i, entry] of entries.entries()) {
    try {
      await restoreOne(sv, entry, i === entries.length - 1);
    } catch (e) {
      void vscode.window.showErrorMessage(`Restore ${entry.sessionName} failed: ${errText(e)}`);
    }
  }
  await sv.refresher.refreshNow();
}

async function restoreAllCommand(sv: Services): Promise<void> {
  const entries = [...sv.refresher.current.restorable];
  if (entries.length === 0) {
    void vscode.window.showInformationMessage('No sessions to restore.');
    return;
  }
  const failures: string[] = [];
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Restoring agent sessions' },
    async (progress) => {
      for (const [i, entry] of entries.entries()) {
        progress.report({ message: `${entry.sessionName} (${i + 1}/${entries.length})`, increment: 100 / entries.length });
        try {
          await restoreOne(sv, entry, false);
        } catch (e) {
          failures.push(`${entry.sessionName}: ${errText(e)}`);
        }
      }
    },
  );
  await sv.refresher.refreshNow();
  if (failures.length > 0) {
    void vscode.window.showErrorMessage(`Restored ${entries.length - failures.length}/${entries.length}. Failed: ${failures.join('; ')}`);
  } else {
    void vscode.window.showInformationMessage(`Restored ${entries.length} agent session(s).`);
  }
}

async function dismissCommand(sv: Services, arg: Arg): Promise<void> {
  for (const e of entriesOf(sv, arg)) await sv.registry.remove(e.id);
  await sv.refresher.refreshNow();
  await sv.refresher.refreshGit();
}

async function restartAgentCommand(sv: Services, arg: Arg): Promise<void> {
  if (arg?.kind !== 'session' || !arg.s.managed || arg.s.status !== 'exited' || !arg.s.agentPaneId || !arg.s.session.tags) {
    void vscode.window.showInformationMessage('Select a managed session whose agent has exited.');
    return;
  }
  const tags = arg.s.session.tags;
  const provider = findProvider(sv, tags.provider);
  if (!provider) {
    void vscode.window.showErrorMessage(notConfigured(tags.provider));
    return;
  }
  try {
    await relaunchAgent(await launcherDeps(sv), arg.s.agentPaneId, provider, { corralId: tags.id, sessionName: arg.s.session.name });
    await sv.refresher.refreshNow();
  } catch (e) {
    void vscode.window.showErrorMessage(`Restart agent failed: ${errText(e)}`);
  }
}

export function registerRestore(sv: Services, sessionsView: SessionsView): vscode.Disposable[] {
  let notified = false;
  const reg = vscode.commands.registerCommand;
  const sub = sv.refresher.onDidChange((m) => {
    if (notified || !m.tmuxAvailable || m.restorable.length === 0) return;
    notified = true;
    const n = m.restorable.length;
    void vscode.window.showInformationMessage(`${n} agent session(s) can be restored`, 'Restore all', 'Show').then((choice) => {
      if (choice === 'Restore all') return restoreAllCommand(sv);
      if (choice === 'Show') return sessionsView.revealRestorable();
      return undefined;
    });
  });
  return [
    sub,
    reg('corral.restoreSession', (a?: Arg) => restoreCommand(sv, a)),
    reg('corral.restoreAll', () => restoreAllCommand(sv)),
    reg('corral.dismissRestorable', (a?: Arg) => dismissCommand(sv, a)),
    reg('corral.restartAgent', (a?: Arg) => restartAgentCommand(sv, a)),
  ];
}
