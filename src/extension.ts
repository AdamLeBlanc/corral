import * as path from 'node:path';
import * as vscode from 'vscode';
import { Refresher } from './services/refresher';
import type { Services } from './services/services';
import { getSettings, onSettingsChanged } from './settings';
import { installNotifier } from './state/notifierInstall';
import { resolveStateDir } from './state/paths';
import { Registry } from './state/registry';
import { StatusStore } from './state/status';
import { TmuxClient } from './tmux/client';
import { SessionsView } from './views/sessionsView';

let services: Services | undefined;

export function getServices(): Services {
  if (!services) throw new Error('Agent tmux Manager is not activated');
  return services;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const out = vscode.window.createOutputChannel('Agent tmux');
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

  const refresher = new Refresher({ tmux, status, registry, workspaceState: context.workspaceState, settings: getSettings, log });
  services = { tmux, status, registry, refresher, stateDir, notifierPath, settings: getSettings };

  const sessionsView = new SessionsView(refresher, context.workspaceState);
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(stateDir), 'status/*'));
  const onStatusFile = (): void => void refresher.refreshNow();

  context.subscriptions.push(
    sessionsView,
    watcher,
    watcher.onDidCreate(onStatusFile),
    watcher.onDidChange(onStatusFile),
    watcher.onDidDelete(onStatusFile),
    vscode.commands.registerCommand('agentTmux.refresh', () => refresher.refreshGit()),
    onSettingsChanged((e) => {
      if (e.affectsConfiguration('agentTmux.tmuxPath') || e.affectsConfiguration('agentTmux.stateDir')) {
        void vscode.window.showInformationMessage('Agent tmux: reload the window to apply the tmux path / state directory change.');
      }
      void refresher.refreshNow();
    }),
    { dispose: () => refresher.stop() },
  );

  refresher.start();
}

export function deactivate(): void {
  services?.refresher.stop();
  services = undefined;
}
