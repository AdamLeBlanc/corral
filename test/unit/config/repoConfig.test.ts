import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadRepoConfig } from '../../../src/config/repoConfig';

describe('loadRepoConfig', () => {
  it('file overrides settings key by key', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'atm-rc-'));
    await writeFile(join(repo, '.agent-tmux.json'), JSON.stringify({ copy: ['.env*'], setup: 'npm i' }));
    expect(await loadRepoConfig(repo, { copy: ['.env'] })).toEqual({ copy: ['.env*'], link: [], setup: 'npm i', env: {} });
  });

  it('missing or invalid file falls back to settings and empty defaults', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'atm-rc-'));
    expect(await loadRepoConfig(repo, { link: ['data'] })).toEqual({ copy: [], link: ['data'], setup: '', env: {} });
    await writeFile(join(repo, '.agent-tmux.json'), '{nope');
    expect((await loadRepoConfig(repo, {})).setup).toBe('');
    await writeFile(join(repo, '.agent-tmux.json'), JSON.stringify({ copy: 'x', setup: 3, env: { A: 1 } }));
    expect(await loadRepoConfig(repo, {})).toEqual({ copy: [], link: [], setup: '', env: {} });
  });
});
