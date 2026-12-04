import { existsSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BUILTIN_PROVIDERS, mergeProviders, type Provider } from '../config/providers';
import { loadRepoConfig } from '../config/repoConfig';
import { listGpus } from '../env/gpu';
import { GitError, runGit } from '../git/exec';
import {
  addWorktree, branchUpstreams, currentBranch, defaultBranch, defaultWorktreePath, fetchRemotes, listBranches,
  listRemoteBranches, listRemoteUrls, refExists, type RemoteRef,
} from '../git/worktrees';
import { checkoutPrWorktree, listOpenPrs, matchPrBranches, remoteForRepo, type PullRequest } from '../github/prs';
import type { WorktreeView } from '../model/types';
import type { Services } from '../services/services';
import { launcherDeps } from '../services/launcherDeps';
import { createManagedSession, type LaunchRequest } from '../services/sessionLauncher';
import { getSettings } from '../settings';
import { runWorktreeSetup } from '../worktree/setup';
import {
  defaultSessionName, gpuChoices, orderWorktreeChoices, parseGpuList, prBranchName, prGhBranch, validateNewBranchName,
  type GpuSelection,
} from './newSessionModel';

const LAST_PROVIDER_KEY = 'corral.lastProvider';

/** A Worktrees view node (`.w`) or a bare WorktreeView-like value. */
type WorktreeArg = { w: WorktreeView } | { worktree: { path: string; branch: string | null }; repo: string; base?: string };

interface Target {
  repo: string;
  worktreePath: string;
  branch: string;
  base: string;
  isNew: boolean;
  existingBranch: boolean;
  /** Remote-tracking ref (e.g. `origin/feat/x`) the new local branch should track; remote picks only. */
  track?: string;
  /** The worktree has a detached HEAD; `branch` then holds its directory name. */
  detached?: boolean;
  /**
   * PR picks only: the worktree starts detached at `base` and `gh pr checkout <number>` sets up the branch inside
   * it, with `--branch <ghBranch>` when prBranchName chose a name other than the head's. The branch gh reports
   * afterwards is the one used.
   */
  pr?: { number: number; ghBranch?: string };
}

const errText = (e: unknown): string => (e instanceof GitError ? e.stderr.trim() || e.message : e instanceof Error ? e.message : String(e));

async function pickProvider(providers: Provider[], last: string | undefined): Promise<Provider | undefined> {
  const sorted = [...providers.filter((p) => p.id === last), ...providers.filter((p) => p.id !== last)];
  const pick = await vscode.window.showQuickPick(
    sorted.map((p) => ({ label: p.label, description: p.id === last ? 'last used' : undefined, p })),
    { placeHolder: 'Select agent provider' },
  );
  return pick?.p;
}

async function pickRepo(sv: Services): Promise<string | undefined> {
  const repos = sv.refresher.current.repos.map((r) => r.root);
  if (repos.length === 0) {
    void vscode.window.showWarningMessage('No git repository is open in this window.');
    return undefined;
  }
  if (repos.length === 1) return repos[0];
  const pick = await vscode.window.showQuickPick(repos.map((r) => ({ label: path.basename(r), description: r, r })), {
    placeHolder: 'Select repository',
  });
  return pick?.r;
}

async function validateRefFormat(repo: string, name: string): Promise<string | null> {
  try {
    await runGit(repo, ['check-ref-format', '--branch', name]);
    return null;
  } catch {
    return `${name} is not a valid branch name`;
  }
}

async function askBranchName(repo: string, branches: string[]): Promise<string | undefined> {
  return vscode.window.showInputBox({
    prompt: 'New branch name',
    placeHolder: 'feat/my-change',
    validateInput: async (v) => validateNewBranchName(v, branches) ?? (await validateRefFormat(repo, v)) ?? undefined,
  });
}

async function askBase(repo: string, branches: string[], current: string): Promise<string | undefined> {
  const ordered = [current, ...branches.filter((b) => b !== current)];
  const pick = await vscode.window.showQuickPick(
    ordered.map((b) => ({ label: b, description: b === current ? 'current' : undefined })),
    { placeHolder: 'Base branch for the new worktree' },
  );
  return pick?.label;
}

async function pickWorktree(sv: Services, repo: string): Promise<Target | undefined> {
  const rv = sv.refresher.current.repos.find((r) => r.root === repo);
  // PRs load alongside the fetch. listOpenPrs never throws: without a working gh there are simply no PR choices.
  const [, prList] = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: 'Fetching remotes and pull requests…' },
    () => Promise.all([
      fetchRemotes(repo).catch((e: unknown) => {
        void vscode.window.showWarningMessage(`Could not fetch remotes; showing branches from the last fetch. ${errText(e)}`);
      }),
      listOpenPrs(repo),
    ]),
  );
  const branches = await listBranches(repo).catch(() => [] as string[]);
  const remotes = await listRemoteBranches(repo).catch(() => [] as RemoteRef[]);
  const defBranch = await defaultBranch(repo).catch(() => 'main');
  const remoteUrls = await listRemoteUrls(repo).catch(() => [] as Array<{ name: string; url: string }>);
  const worktrees = (rv?.worktrees ?? []).map((w) => ({ path: w.worktree.path, branch: w.worktree.branch, state: w.state }));
  const prBranches = prList
    ? matchPrBranches({
      branches: [...new Set([...branches, ...worktrees.flatMap((w) => (w.branch ? [w.branch] : []))])],
      upstreams: await branchUpstreams(repo), remotes: remoteUrls, baseRepo: prList.base.nameWithOwner, prs: prList.prs,
    })
    : new Map<string, PullRequest>();
  const choices = orderWorktreeChoices(worktrees, branches, remotes, prList?.prs ?? [], prBranches);
  const pick = await vscode.window.showQuickPick(choices, { placeHolder: 'Select worktree' });
  if (!pick) return undefined;
  if (pick.type === 'existing') {
    const wv = rv?.worktrees.find((w) => w.worktree.path === pick.path);
    return {
      repo, worktreePath: pick.path, branch: pick.branch ?? path.basename(pick.path),
      base: wv?.base ?? (await currentBranch(repo)) ?? 'HEAD', isNew: false, existingBranch: true,
      detached: pick.branch === null,
    };
  }
  if (pick.type === 'pr' && prList) {
    const branch = prBranchName(pick.pr, defBranch, branches, prBranches);
    return prTarget(sv, repo, pick.pr, remoteForRepo(remoteUrls, prList.base.nameWithOwner), branch);
  }
  if (pick.type === 'remote') {
    return {
      repo, worktreePath: defaultWorktreePath(repo, pick.branch, sv.settings().worktreeRoot), branch: pick.branch,
      base: await defaultBranch(repo).catch(() => 'HEAD'), track: `${pick.remote}/${pick.branch}`,
      isNew: true, existingBranch: false,
    };
  }
  if (pick.type === 'branch') {
    return {
      repo, worktreePath: defaultWorktreePath(repo, pick.branch, sv.settings().worktreeRoot), branch: pick.branch,
      base: await defaultBranch(repo).catch(() => 'HEAD'), isNew: true, existingBranch: true,
    };
  }
  const branch = await askBranchName(repo, branches);
  if (!branch) return undefined;
  let base = (await currentBranch(repo)) ?? 'HEAD';
  if (pick.type === 'newWithBase') {
    const chosen = await askBase(repo, branches, base);
    if (!chosen) return undefined;
    base = chosen;
  }
  return {
    repo, worktreePath: defaultWorktreePath(repo, branch, sv.settings().worktreeRoot), branch, base,
    isNew: true, existingBranch: false,
  };
}

/**
 * A PR is checked out by `gh pr checkout`. The base is the PR's target branch, preferring the ref of the remote
 * that points at gh's base repo, so the Changes view shows the PR's own diff.
 */
async function prTarget(sv: Services, repo: string, pr: PullRequest, remote: string | null, branch: string): Promise<Target> {
  let base: string;
  if (remote && (await refExists(repo, `refs/remotes/${remote}/${pr.baseRefName}`))) base = `${remote}/${pr.baseRefName}`;
  else if (await refExists(repo, `refs/heads/${pr.baseRefName}`)) base = pr.baseRefName;
  else base = await defaultBranch(repo).catch(() => 'HEAD');
  return {
    repo, worktreePath: defaultWorktreePath(repo, branch, sv.settings().worktreeRoot), branch, base,
    isNew: true, existingBranch: false, pr: { number: pr.number, ghBranch: prGhBranch(pr, branch) },
  };
}

function targetFromArg(arg: WorktreeArg): Target {
  const wv = 'w' in arg ? arg.w : arg;
  const base = ('base' in wv ? wv.base : undefined) ?? 'HEAD';
  return {
    repo: wv.repo, worktreePath: wv.worktree.path, branch: wv.worktree.branch ?? path.basename(wv.worktree.path),
    base, isNew: false, existingBranch: true, detached: wv.worktree.branch === null,
  };
}

async function pickGpu(sv: Services, repo: string): Promise<GpuSelection | undefined | null> {
  if (!getSettings(vscode.Uri.file(repo)).gpuPicker) return { mode: 'unset' };
  const gpus = await listGpus();
  if (gpus.length === 0) return { mode: 'unset' };
  const entries = (await sv.registry.list()).map((e) => ({ sessionName: e.sessionName, env: e.env }));
  const items = gpuChoices(gpus, entries);
  const pick = await vscode.window.showQuickPick(items, { placeHolder: 'GPU visibility (CUDA_VISIBLE_DEVICES)' });
  if (!pick) return null;
  if (pick.value !== 'custom') return pick.value;
  const text = await vscode.window.showInputBox({
    prompt: 'GPU indices, comma-separated', placeHolder: '0,1',
    validateInput: (v) => (parseGpuList(v) ? undefined : 'Enter indices like 0,1'),
  });
  const ids = text === undefined ? null : parseGpuList(text);
  return ids ? { mode: 'ids', ids } : null;
}

async function run(sv: Services, state: vscode.Memento, arg?: WorktreeArg): Promise<void> {
  const settings = sv.settings();
  const providers = mergeProviders(BUILTIN_PROVIDERS, settings.providers);
  const provider = await pickProvider(providers, state.get<string>(LAST_PROVIDER_KEY));
  if (!provider) return;

  let target: Target | undefined;
  if (arg) {
    target = targetFromArg(arg);
  } else {
    const repo = await pickRepo(sv);
    if (!repo) return;
    target = await pickWorktree(sv, repo);
  }
  if (!target) return;

  const gpu = await pickGpu(sv, target.repo);
  if (!gpu) return;

  const live = sv.refresher.current.sessions.filter(
    (s) => !s.session.isView && s.managed && s.session.tags?.worktree === target.worktreePath,
  );
  if (live.length > 0) {
    const ok = await vscode.window.showWarningMessage(
      `${target.worktreePath} already has a live agent session (${live.map((s) => s.session.name).join(', ')}).`,
      { modal: true }, 'Launch anyway',
    );
    if (ok !== 'Launch anyway') return;
  }

  await state.update(LAST_PROVIDER_KEY, provider.id);
  let branch = target.branch;
  try {
    const folder = vscode.Uri.file(target.repo);
    const cfg = await loadRepoConfig(target.repo, getSettings(folder).worktreeSetup);
    if (target.isNew) {
      // git worktree add accepts an empty directory but not a non-empty one; check before creating anything.
      if (existsSync(target.worktreePath) && readdirSync(target.worktreePath).length > 0) {
        throw new Error(`${target.worktreePath} already exists. Remove it or open the worktree that is there.`);
      }
      if (target.pr) {
        branch = await checkoutPrWorktree(target.repo, {
          path: target.worktreePath, base: target.base, number: target.pr.number, expectedBranch: target.branch,
          ghBranch: target.pr.ghBranch,
        });
      } else {
        await addWorktree(target.repo, {
          path: target.worktreePath, branch: target.branch, base: target.base, existingBranch: target.existingBranch,
          track: target.track,
        });
      }
      // Setup problems never abort the launch: the worktree exists and the agent can still start.
      try {
        const res = await runWorktreeSetup(target.repo, target.worktreePath, cfg);
        if (res.skipped.length > 0) {
          void vscode.window.showInformationMessage(`Worktree setup skipped: ${res.skipped.join(', ')}`);
        }
      } catch (e) {
        void vscode.window.showWarningMessage(`Worktree setup failed: ${errText(e)}. Launching the session anyway.`);
      }
    }
    // No name prompt: the default is short and "Rename Session" changes it later. Clashes get -2, -3 at launch.
    const name = defaultSessionName(target.repo, branch, {
      defaultBranch: await defaultBranch(target.repo).catch(() => 'main'),
      detached: target.detached,
    });
    const req: LaunchRequest = {
      provider, repo: target.repo, worktree: target.worktreePath, branch, base: target.base,
      sessionName: name, gpu, extraEnv: cfg.env, runSetupCommand: target.isNew, setupCommand: cfg.setup,
    };
    const { sessionId } = await createManagedSession(await launcherDeps(sv), req);
    // Look the session up directly: refreshNow may join a poll that began before the session existed.
    const created = (await sv.tmux.snapshot()).sessions.find((s) => s.id === sessionId);
    if (created) sv.terminals.openSession(created);
    else void vscode.window.showWarningMessage('The new session was created but could not be found in tmux to open.');
    await sv.refresher.refreshNow();
    await sv.refresher.refreshGit();
  } catch (e) {
    void vscode.window.showErrorMessage(`New agent session failed: ${errText(e)}`);
  }
}

export function registerNewSession(sv: Services, state: vscode.Memento): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('corral.newSession', () => run(sv, state)),
    vscode.commands.registerCommand('corral.newSessionInWorktree', (arg?: WorktreeArg) => run(sv, state, arg)),
  ];
}
