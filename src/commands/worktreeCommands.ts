import * as path from 'node:path';
import * as vscode from 'vscode';
import { listBranches } from '../git/worktrees';
import type { WorktreesNode } from '../model/worktreesTree';
import type { SessionsNode } from '../model/sessionsTree';
import type { RegistryEntry, WorktreeView } from '../model/types';
import { BASES_KEY } from '../services/refresher';
import type { Services } from '../services/services';
import { baseUri, EMPTY_REF } from '../views/baseContent';
import type { WorktreesView } from '../views/worktreesView';

type Arg = WorktreesNode | SessionsNode | undefined;

/** The worktree a node belongs to: a Worktrees node, or a managed session node (from either view). */
function resolveWorktree(sv: Services, arg: Arg): WorktreeView | undefined {
  if (!arg) return undefined;
  if ('w' in arg && arg.kind !== 'window' && arg.kind !== 'pane') return arg.w;
  const s = arg.kind === 'session' || arg.kind === 'window' || arg.kind === 'pane' ? arg.s : undefined;
  const wt = s?.session.tags?.worktree;
  if (!wt) return undefined;
  return sv.refresher.current.repos.flatMap((r) => r.worktrees).find((w) => w.worktree.path === wt);
}

function need(sv: Services, arg: Arg): WorktreeView | undefined {
  const w = resolveWorktree(sv, arg);
  if (!w) void vscode.window.showInformationMessage('Select a worktree in the Worktrees view.');
  return w;
}

export function registerWorktreeCommands(sv: Services, view: WorktreesView, state: vscode.Memento): vscode.Disposable[] {
  const reg = vscode.commands.registerCommand;
  return [
    reg('agentTmux.openChange', async (n?: WorktreesNode) => {
      if (n?.kind !== 'change') return;
      const { w, f, leftRef } = n;
      const wt = w.worktree.path;
      const branch = w.worktree.branch ?? '(detached)';
      const leftPath = f.oldPath ?? f.path;
      const left = f.kind === 'A' || f.kind === 'U' ? baseUri(wt, EMPTY_REF, f.path) : baseUri(wt, leftRef, leftPath);
      const right = f.kind === 'D' ? baseUri(wt, EMPTY_REF, f.path) : vscode.Uri.file(path.join(wt, f.path));
      await vscode.commands.executeCommand('vscode.diff', left, right, `${f.path} (${branch} vs base)`);
    }),
    reg('agentTmux.openWorktreeFile', async (n?: WorktreesNode) => {
      if (n?.kind !== 'file') return;
      await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(path.join(n.w.worktree.path, n.relPath)));
    }),
    reg('agentTmux.openWorktreeInNewWindow', async (n?: Arg) => {
      const w = need(sv, n);
      if (w) await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(w.worktree.path), { forceNewWindow: true });
    }),
    reg('agentTmux.addWorktreeToWorkspace', (n?: Arg) => {
      const w = need(sv, n);
      if (!w) return;
      const uri = vscode.Uri.file(w.worktree.path);
      if (vscode.workspace.workspaceFolders?.some((f) => f.uri.fsPath === uri.fsPath)) return;
      vscode.workspace.updateWorkspaceFolders(vscode.workspace.workspaceFolders?.length ?? 0, 0, { uri, name: w.worktree.branch ?? undefined });
    }),
    reg('agentTmux.revealWorktree', async (n?: Arg) => {
      const w = need(sv, n);
      if (w) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(w.worktree.path));
    }),
    reg('agentTmux.copyWorktreePath', async (n?: Arg) => {
      const w = need(sv, n);
      if (w) await vscode.env.clipboard.writeText(w.worktree.path);
    }),
    reg('agentTmux.showSessionChanges', async (n?: Arg) => {
      const w = need(sv, n);
      if (w) await view.revealChanges(w);
    }),
    reg('agentTmux.toggleChangesMode', (n?: Arg) => {
      const w = need(sv, n);
      if (w) view.toggleMode(w);
    }),
    reg('agentTmux.toggleFilesShowAll', (n?: Arg) => {
      const w = need(sv, n);
      if (w) view.toggleShowAll(w);
    }),
    reg('agentTmux.changeBase', async (n?: Arg) => {
      const w = need(sv, n);
      if (!w) return;
      let branches: string[];
      try {
        branches = await listBranches(w.repo);
      } catch (e) {
        void vscode.window.showErrorMessage(`Could not list branches: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      const pick = await vscode.window.showQuickPick(
        branches.map((b) => ({ label: b, description: b === w.base ? 'current base' : undefined })),
        { placeHolder: `Base branch for ${w.worktree.branch ?? w.worktree.path}` },
      );
      if (!pick || pick.label === w.base) return;
      await setBase(sv, state, w, pick.label);
    }),
  ];
}

async function setBase(sv: Services, state: vscode.Memento, w: WorktreeView, base: string): Promise<void> {
  const live = w.sessions.filter((s) => s.managed && !s.session.isView);
  const errors: string[] = [];
  // A single setOption per live session; tags are not re-applied wholesale.
  for (const s of live) {
    await sv.tmux
      .setOption({ scope: 'session', target: s.session.id, name: '@atm_base', value: base })
      .catch((e) => errors.push(`${s.session.name}: ${e instanceof Error ? e.message : String(e)}`));
  }
  const entries: RegistryEntry[] = w.registry.map((e) => ({ ...e, base }));
  for (const e of entries) await sv.registry.put(e).catch((err) => errors.push(`registry ${e.id}: ${String(err)}`));
  if (live.length === 0) {
    const bases = { ...state.get<Record<string, string>>(BASES_KEY, {}) };
    bases[w.worktree.path] = base;
    await state.update(BASES_KEY, bases);
  }
  if (errors.length > 0) void vscode.window.showWarningMessage(`Some updates failed: ${errors.join('; ')}`);
  await sv.refresher.refreshGit();
}
