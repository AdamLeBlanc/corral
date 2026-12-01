import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TMUX_LINES } from '../../src/tmux/defaults';

describe('package.json', () => {
  it('agentTmux.tmuxDefaults default matches DEFAULT_TMUX_LINES', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.contributes.configuration.properties['agentTmux.tmuxDefaults'].default).toEqual(DEFAULT_TMUX_LINES);
  });
});
