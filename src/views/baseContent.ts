import * as vscode from 'vscode';
import { showFileAtRef } from '../git/changes';

export const BASE_SCHEME = 'corral-base';
/** Ref of the always-empty document (the missing side of added/deleted files). */
export const EMPTY_REF = 'EMPTY';

export function baseUri(worktree: string, ref: string, relPath: string): vscode.Uri {
  return vscode.Uri.from({
    scheme: BASE_SCHEME,
    path: `/${relPath}`,
    query: encodeURIComponent(JSON.stringify({ worktree, ref })),
  });
}

export class BaseContentProvider implements vscode.TextDocumentContentProvider {
  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    let q: { worktree?: string; ref?: string };
    try {
      q = JSON.parse(decodeURIComponent(uri.query)) as { worktree?: string; ref?: string };
    } catch {
      return '';
    }
    if (!q.worktree || !q.ref || q.ref === EMPTY_REF) return '';
    return showFileAtRef(q.worktree, q.ref, uri.path.replace(/^\//, ''));
  }
}

export function registerBaseContent(): vscode.Disposable {
  return vscode.workspace.registerTextDocumentContentProvider(BASE_SCHEME, new BaseContentProvider());
}
