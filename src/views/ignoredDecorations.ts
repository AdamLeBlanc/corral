import * as vscode from 'vscode';

/**
 * Marks a Files item's resourceUri as gitignored. The query keeps the decoration on Corral's own items:
 * Explorer and editor tabs use plain file URIs and are never touched.
 */
export const IGNORED_QUERY = 'corral-ignored';

export function entryUri(abs: string, ignored: boolean): vscode.Uri {
  const uri = vscode.Uri.file(abs);
  return ignored ? uri.with({ query: IGNORED_QUERY }) : uri;
}

/** Dims gitignored entries in the Worktrees view's Files tree. */
export class IgnoredDecorations implements vscode.FileDecorationProvider {
  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== 'file' || uri.query !== IGNORED_QUERY) return undefined;
    return { color: new vscode.ThemeColor('gitDecoration.ignoredResourceForeground'), tooltip: 'Ignored by git' };
  }
}
