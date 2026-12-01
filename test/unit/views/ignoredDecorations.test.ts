import { describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';

vi.mock('vscode', () => ({
  ThemeColor: class {
    constructor(public id: string) {}
  },
}));

const { IgnoredDecorations } = await import('../../../src/views/ignoredDecorations');

describe('IgnoredDecorations', () => {
  it('dims only Corral file items marked ignored', () => {
    const p = new IgnoredDecorations();
    expect(p.provideFileDecoration({ scheme: 'file', query: 'corral-ignored' } as vscode.Uri)).toEqual({
      color: { id: 'gitDecoration.ignoredResourceForeground' },
      tooltip: 'Ignored by git',
    });
    expect(p.provideFileDecoration({ scheme: 'file', query: '' } as vscode.Uri)).toBeUndefined();
    expect(p.provideFileDecoration({ scheme: 'untitled', query: 'corral-ignored' } as vscode.Uri)).toBeUndefined();
  });
});
