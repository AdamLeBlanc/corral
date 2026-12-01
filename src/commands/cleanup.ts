import * as vscode from 'vscode';
import { runGit } from '../git/exec';
import { removeWorktree, worktreeSafety } from '../git/worktrees';
import type { SessionsNode } from '../model/sessionsTree';
import type { WorktreeView } from '../model/types';
import type { WorktreesNode } from '../model/worktreesTree';
import type { Services } from '../services/services';
import { cleanupOptions } from './cleanupPlan';
import { confirmKill, resolveSession } from './tmuxControls';
import { runWorktreeRemoval, type RemovalResult } from './worktreeRemoval';

const KEEP = 'Keep worktree';
const REMOVE = 'Remove worktree';
const REMOVE_AND_BRANCH = 'Remove worktree and delete branch';

type Choice = 'keep' | 'remove' | 'remove-branch';

function findWorktree(sv: Services, repo: string, path: string): WorktreeView | undefined {
  return sv.refresher.current.repos
    .flatMap((r) => r.worktrees)
    .find((w) => w.worktree.path === path && (w.repo === repo || !repo));
}

/** A failed safety check is "unknown", not "clean": the dialog warns and removal then needs force. */
async function safetyOf(w: WorktreeView): Promise<{ dirty: number; unpushed: number } | null> {
  try {
    return await worktreeSafety(w.worktree.path, w.base);
  } catch {
    return null;
  }
}

async function askRemoval(message: string, warning: string | null, allowKeep: boolean): Promise<Choice | undefined> {
  const buttons = allowKeep ? [KEEP, REMOVE, REMOVE_AND_BRANCH] : [REMOVE, REMOVE_AND_BRANCH];
  const picked = await vscode.window.showWarningMessage(message, { modal: true, detail: warning ?? undefined }, ...buttons);
  if (picked === REMOVE) return 'remove';
  if (picked === REMOVE_AND_BRANCH) return 'remove-branch';
  return allowKeep ? 'keep' : undefined; // dismissing the kill dialog keeps the worktree
}

async function removeWorktreeFor(sv: Services, w: WorktreeView, choice: Choice, warned: boolean): Promise<RemovalResult> {
  if (choice === 'keep') return {};
  const branch = w.worktree.branch;
  return runWorktreeRemoval(
    {
      removeWorktree: (repo, path, o) => removeWorktree(repo, path, o),
      deleteBranch: (repo, b) => runGit(repo, ['branch', '-D', b]).then(() => undefined),
      removeRegistry: (id) => sv.registry.remove(id),
      removeStatus: (id) => sv.status.remove(id),
    },
    {
      repo: w.repo,
      path: w.worktree.path,
      force: warned, // only after a warning (real or unknown) was shown and accepted
      deleteBranch: choice === 'remove-branch' && branch ? branch : undefined,
      // Registry entries pointing at a removed worktree can never be restored.
      registryIds: w.registry.map((e) => e.id),
    },
  );
}

async function killViewSessions(sv: Services, name: string): Promise<void> {
  const snap = await sv.tmux.snapshot();
  const prefix = `${name}-view-`;
  for (const s of snap.sessions) {
    if (s.isView && s.name.startsWith(prefix)) await sv.tmux.killSession(s.id).catch(() => undefined);
  }
}

async function killSessionCommand(sv: Services, node: SessionsNode | undefined): Promise<void> {
  const s = await resolveSession(sv, node);
  if (!s) return;
  const name = s.session.name;
  const tags = s.session.tags;

  let wv: WorktreeView | undefined;
  let choice: Choice = 'keep';
  let warned = false;

  if (!s.managed || !tags) {
    if (!(await confirmKill(`Kill tmux session ${name}?`))) return;
  } else {
    wv = findWorktree(sv, tags.repo, tags.worktree);
    const others = wv ? wv.sessions.filter((x) => x.managed && x.session.id !== s.session.id).length : 0;
    const candidate = cleanupOptions({ worktree: wv ?? null, otherLiveSessions: others, safety: { dirty: 0, unpushed: 0 } });
    if (candidate.ask && wv) {
      const opts = cleanupOptions({ worktree: wv, otherLiveSessions: others, safety: await safetyOf(wv) });
      const picked = await askRemoval(`Kill session ${name}?`, opts.warning, true);
      choice = picked ?? 'keep';
      warned = opts.warning !== null;
    } else if (!(await confirmKill(`Kill session ${name}?`))) {
      return;
    }
  }

  // Worktree first: if its removal fails, the session is still alive and nothing is orphaned.
  // A failed worktree removal throws before anything is killed: the session is still alive and nothing is orphaned.
  // A failed branch deletion is reported only after the session is killed: the worktree is gone, so the session must go.
  const { branchError } = wv ? await removeWorktreeFor(sv, wv, choice, warned) : {};
  await killViewSessions(sv, name);
  await sv.tmux.killSession(s.session.id);
  if (tags) {
    await sv.registry.remove(tags.id); // no-op if removeWorktreeFor already dropped it
    await sv.status.remove(tags.id);
  }
  if (branchError !== undefined) throw branchError;
}

async function removeWorktreeCommand(sv: Services, node: WorktreesNode | undefined): Promise<void> {
  if (node?.kind !== 'worktree') {
    void vscode.window.showInformationMessage('Select a worktree in the Worktrees view.');
    return;
  }
  const w = findWorktree(sv, node.w.repo, node.w.worktree.path) ?? node.w;
  if (w.worktree.isMain) {
    void vscode.window.showInformationMessage('The main worktree cannot be removed.');
    return;
  }
  if (w.sessions.length > 0) {
    void vscode.window.showWarningMessage(`${w.worktree.branch ?? w.worktree.path} has live sessions. Kill its sessions first.`);
    return;
  }
  const opts = cleanupOptions({ worktree: w, otherLiveSessions: 0, safety: w.worktree.prunable ? null : await safetyOf(w) });
  // A prunable worktree has no directory left to lose: no warning, and removal is just a prune.
  const warning = w.worktree.prunable ? null : opts.warning;
  const choice = await askRemoval(`Remove worktree ${w.worktree.branch ?? w.worktree.path}?`, warning, false);
  if (!choice) return;
  const { branchError } = await removeWorktreeFor(sv, w, choice, warning !== null);
  if (branchError !== undefined) throw branchError;
}

export function registerCleanup(sv: Services): vscode.Disposable[] {
  const reg = (id: string, fn: (node: never) => Promise<void>): vscode.Disposable =>
    vscode.commands.registerCommand(id, async (node?: never) => {
      try {
        await fn(node as never);
      } catch (e) {
        void vscode.window.showErrorMessage(`Corral: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        await sv.refresher.refreshGit().catch(() => undefined);
      }
    });
  return [
    reg('corral.killSession', (n: SessionsNode | undefined) => killSessionCommand(sv, n)),
    reg('corral.removeWorktree', (n: WorktreesNode | undefined) => removeWorktreeCommand(sv, n)),
  ];
}
