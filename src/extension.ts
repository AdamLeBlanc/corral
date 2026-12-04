import * as path from 'node:path';
import * as vscode from 'vscode';
import { registerRestore } from './commands/restore';
import { registerCleanup } from './commands/cleanup';
import { registerWorktreeCommands } from './commands/worktreeCommands';
import { registerNewSession } from './commands/newSession';
import { registerTmuxControls } from './commands/tmuxControls';
import { Refresher } from './services/refresher';
import type { Services } from './services/services';
import { getSettings, onSettingsChanged } from './settings';
import { probeCgroupDelegation } from './env/cgroup';
import { installNotifier, installScript } from './state/notifierInstall';
import { resolveStateDir } from './state/paths';
import { Registry } from './state/registry';
import { StatusStore } from './state/status';
import type { SessionsNode } from './model/sessionsTree';
import type { SessionView } from './model/types';
import { TerminalManager } from './terminals/terminals';
import { TmuxClient } from './tmux/client';
import { AttentionUi } from './ui/attention';
import { registerBaseContent } from './views/baseContent';
import { SessionsView } from './views/sessionsView';
import { WorktreesView } from './views/worktreesView';

let services: Services | undefined;

export function getServices(): Services {
  if (!services) throw new Error('Corral is not activated');
  return services;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const out = vscode.window.createOutputChannel('Corral');
  context.subscriptions.push(out);
  const log = (msg: string): void => out.appendLine(`[${new Date().toISOString()}] ${msg}`);

  const settings = getSettings();
  const stateDir = resolveStateDir(settings.stateDir);
  const tmux = new TmuxClient({ tmuxPath: settings.tmuxPath });
  const status = new StatusStore(stateDir);
  const registry = new Registry(stateDir);

  let notifierPath = path.join(stateDir, 'bin', 'notifier.sh');
  try {
    notifierPath = await installNotifier(context.asAbsolutePath('resources/notifier.sh'), stateDir);
  } catch (e) {
    log(`notifier install failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  let cgroupInstalled: string | undefined;
  try {
    cgroupInstalled = await installScript(context.asAbsolutePath('resources/corral-cgroup.sh'), stateDir, 'corral-cgroup.sh');
  } catch (e) {
    log(`cgroup helper install failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  const refresher = new Refresher({ tmux, status, registry, workspaceState: context.workspaceState, settings: getSettings, log });
  const terminals = new TerminalManager(tmux, settings.tmuxPath);
  // Off the activation path; launches await it. A failed probe or install means unwrapped launches, never a failed one.
  const cgroupScript = probeCgroupDelegation()
    .then((probe) => {
      if (!probe.ok) log(`cgroup delegation unavailable (${probe.reason}); agents start without CORRAL_CGROUP_PARENT`);
      return probe.ok ? cgroupInstalled : undefined;
    })
    .catch((e: unknown) => {
      log(`cgroup delegation check failed: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    });
  const sv: Services = { tmux, status, registry, refresher, terminals, stateDir, notifierPath, cgroupScript, settings: getSettings };
  services = sv;

  const sessionsView = new SessionsView(refresher, context.workspaceState);
  const worktreesView = new WorktreesView(refresher);
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(stateDir), 'status/*'));
  const onStatusFile = (): void => void refresher.refreshNow();

  const attention = new AttentionUi({ refresher, status, terminals, treeView: sessionsView.treeView, settings: getSettings });

  context.subscriptions.push(
    sessionsView,
    worktreesView,
    registerBaseContent(),
    attention,
    terminals,
    refresher.onDidChange(() => void terminals.adopt()),
    vscode.commands.registerCommand('corral.openSession', async (node?: SessionsNode) => {
      let opened: SessionView | undefined;
      if (node?.kind === 'session') {
        opened = node.s;
      } else if (node?.kind === 'window' || node?.kind === 'pane') {
        await tmux.selectWindow(node.w.id).catch(() => undefined);
        opened = node.s;
      } else if (!node) {
        const items = refresher.current.sessions.map((s) => ({ label: s.session.name, s }));
        opened = (await vscode.window.showQuickPick(items, { placeHolder: 'Open tmux session' }))?.s;
      }
      if (!opened) return;
      terminals.openSession(opened.session);
      await attention.ackSession(opened);
    }),
    ...registerTmuxControls(services),
    ...registerCleanup(services),
    ...registerRestore(services, sessionsView),
    ...registerNewSession(services, context.globalState),
    ...registerWorktreeCommands(services, worktreesView, context.workspaceState),
    vscode.commands.registerCommand('corral.sendPrefix', () =>
      vscode.commands.executeCommand('workbench.action.terminal.sendSequence', { text: '\u0002' }),
    ),
    vscode.commands.registerCommand('corral.sendKeys', (args?: { text?: string }) =>
      vscode.commands.executeCommand('workbench.action.terminal.sendSequence', { text: args?.text ?? '' }),
    ),
    watcher,
    watcher.onDidCreate(onStatusFile),
    watcher.onDidChange(onStatusFile),
    watcher.onDidDelete(onStatusFile),
    vscode.commands.registerCommand('corral.refresh', () => refresher.refreshGit()),
    onSettingsChanged((e) => {
      if (e.affectsConfiguration('corral.tmuxPath') || e.affectsConfiguration('corral.stateDir')) {
        void vscode.window.showInformationMessage('Corral: reload the window to apply the tmux path / state directory change.');
      }
      void refresher.refreshNow();
    }),
    { dispose: () => refresher.stop() },
  );

  refresher.start();
  void terminals.adopt();
}

export function deactivate(): void {
  services?.refresher.stop();
  services = undefined;
}
