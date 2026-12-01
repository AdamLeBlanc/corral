import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  activeTerminal: undefined as unknown,
  activeTab: undefined as unknown,
  focused: true,
  terminals: [] as unknown[],
  activeListeners: [] as Array<() => void>,
  closeListeners: [] as Array<(t: unknown) => void>,
  contextCalls: [] as Array<[string, string, unknown]>,
}));

vi.mock('vscode', () => {
  class EventEmitter<T> {
    private listeners: Array<(e: T) => void> = [];
    event = (cb: (e: T) => void) => {
      this.listeners.push(cb);
      return { dispose() {} };
    };
    fire(e: T) {
      for (const l of this.listeners) l(e);
    }
    dispose() {}
  }
  return {
    EventEmitter,
    TerminalLocation: { Editor: 1 },
    TabInputTerminal: class {},
    commands: {
      executeCommand: (cmd: string, key: string, value: unknown) => {
        state.contextCalls.push([cmd, key, value]);
        return Promise.resolve();
      },
    },
    window: {
      get activeTerminal() {
        return state.activeTerminal;
      },
      get terminals() {
        return state.terminals;
      },
      get state() {
        return { focused: state.focused };
      },
      tabGroups: {
        get activeTabGroup() {
          return { activeTab: state.activeTab };
        },
        onDidChangeTabs: () => ({ dispose() {} }),
        onDidChangeTabGroups: () => ({ dispose() {} }),
      },
      onDidChangeActiveTerminal: (cb: () => void) => {
        state.activeListeners.push(cb);
        return { dispose() {} };
      },
      onDidCloseTerminal: (cb: (t: unknown) => void) => {
        state.closeListeners.push(cb);
        return { dispose() {} };
      },
      onDidChangeWindowState: () => ({ dispose() {} }),
      createTerminal: () => {
        const t = { name: 'tmux: x', show() {} };
        state.terminals.push(t);
        return t;
      },
    },
  };
});

import { TerminalManager } from '../../../src/terminals/terminals';

const tmux = { getOption: async () => 'C-b' } as unknown as ConstructorParameters<typeof TerminalManager>[0];

function lastFocusKey(): unknown {
  const calls = state.contextCalls.filter(([, k]) => k === 'corral.tmuxTerminalFocused');
  return calls[calls.length - 1]?.[2];
}

function fireActiveTerminalChanged(): void {
  for (const l of state.activeListeners) l();
}

describe('corral.tmuxTerminalFocused', () => {
  beforeEach(() => {
    state.activeTerminal = undefined;
    state.activeTab = undefined;
    state.focused = true;
    state.terminals = [];
    state.activeListeners = [];
    state.closeListeners = [];
    state.contextCalls = [];
  });

  it('is true when our terminal is active even though its tab is not the active editor tab (panel case)', () => {
    const mgr = new TerminalManager(tmux, 'tmux');
    const term = mgr.openSession({ id: '$1', name: 'x' } as never);
    state.activeTerminal = term;
    state.activeTab = { input: {}, label: 'something else' }; // not our terminal's tab
    fireActiveTerminalChanged();
    expect(lastFocusKey()).toBe(true);
  });

  it('drops to false when focus moves from a Corral terminal to a non-Corral one', () => {
    const mgr = new TerminalManager(tmux, 'tmux');
    const term = mgr.openSession({ id: '$1', name: 'x' } as never);
    state.activeTerminal = term;
    fireActiveTerminalChanged();
    expect(lastFocusKey()).toBe(true);
    state.activeTerminal = { name: 'bash' };
    fireActiveTerminalChanged();
    expect(lastFocusKey()).toBe(false);
  });

  it('drops to false when the active Corral terminal is closed without an active-terminal event', () => {
    const mgr = new TerminalManager(tmux, 'tmux');
    const term = mgr.openSession({ id: '$1', name: 'x' } as never);
    state.activeTerminal = term;
    fireActiveTerminalChanged();
    expect(lastFocusKey()).toBe(true);
    // VS Code closes the terminal; the active terminal is now gone and no change event fires.
    state.activeTerminal = undefined;
    for (const l of state.closeListeners) l(term);
    expect(lastFocusKey()).toBe(false);
  });

  it('is false when there is no active terminal', () => {
    const mgr = new TerminalManager(tmux, 'tmux');
    mgr.openSession({ id: '$1', name: 'x' } as never);
    state.activeTerminal = undefined;
    fireActiveTerminalChanged();
    expect(lastFocusKey()).toBe(false);
  });

  it('keeps the watched state tied to tab visibility', () => {
    const mgr = new TerminalManager(tmux, 'tmux');
    const term = mgr.openSession({ id: '$1', name: 'x' } as never);
    state.activeTerminal = term;
    state.activeTab = { input: {}, label: 'something else' };
    expect(mgr.watchedSessionId()).toBeNull();
  });
});
