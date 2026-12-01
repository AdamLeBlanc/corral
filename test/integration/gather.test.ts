import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_PROVIDERS } from '../../src/config/providers';
import { gatherModelInputs, registryUpdates } from '../../src/services/gather';
import { FallbackTracker } from '../../src/model/status';
import type { RegistryEntry } from '../../src/model/types';
import { Registry } from '../../src/state/registry';
import { StatusStore } from '../../src/state/status';
import type { TmuxSession } from '../../src/tmux/types';
import { TmuxClient } from '../../src/tmux/client';
import { withTmux } from '../helpers/tmux';

async function deps(tmux: TmuxClient) {
  const dir = await mkdtemp(join(tmpdir(), 'corral-gather-'));
  return { tmux, status: new StatusStore(dir), registry: new Registry(dir), fallback: new FallbackTracker(), providers: BUILTIN_PROVIDERS, repos: [] };
}

describe('gatherModelInputs', () => {
  it('no server -> serverRunning false', () =>
    withTmux(async (c) => {
      const r = await gatherModelInputs(await deps(c));
      expect(r.tmuxAvailable).toBe(true);
      expect(r.snapshot.serverRunning).toBe(false);
    }));

  it('missing tmux binary -> tmuxAvailable false, no throw', async () => {
    const r = await gatherModelInputs(await deps(new TmuxClient({ tmuxPath: '/nonexistent/tmux' })));
    expect(r.tmuxAvailable).toBe(false);
    expect(r.snapshot).toEqual({ serverRunning: false, sessions: [], windows: [], panes: [] });
  });
});

describe('registryUpdates', () => {
  const entry: RegistryEntry = {
    id: 'i1', sessionName: 'old', provider: 'claude', worktree: '/w', repo: '/r', branch: 'b', base: 'main', env: {}, createdAt: 1,
  };
  const live = (name: string, o: Partial<NonNullable<TmuxSession['tags']>> = {}): TmuxSession => ({
    id: '$1', name, path: '/w', attached: 0, activity: 0, isView: false,
    tags: { id: 'i1', provider: 'claude', worktree: '/w', repo: '/r', branch: 'b', base: 'main', ...o },
  });

  it('returns entry with new name when renamed in tmux', () => {
    expect(registryUpdates([live('new')], [entry])).toEqual([{ ...entry, sessionName: 'new' }]);
  });
  it('copies worktree, branch and base', () => {
    const [u] = registryUpdates([live('old', { worktree: '/w2', branch: 'b2', base: 'dev' })], [entry]);
    expect(u).toMatchObject({ worktree: '/w2', branch: 'b2', base: 'dev' });
  });
  it('ignores view sessions', () => {
    expect(registryUpdates([{ ...live('view'), isView: true }], [entry])).toEqual([]);
  });
  it('duplicate live tag ids -> no update for that id', () => {
    expect(registryUpdates([live('new'), { ...live('other'), id: '$2' }], [entry])).toEqual([]);
  });
  it('unchanged or unmatched -> not returned', () => {
    expect(registryUpdates([live('old')], [entry])).toEqual([]);
    expect(registryUpdates([], [entry])).toEqual([]);
  });
});
