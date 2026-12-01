import { describe, expect, it, vi } from 'vitest';
import { TmuxClient, TmuxNotFoundError, type OptionScope } from '../../../src/tmux/client';

// A missing tmux binary: any call that gets as far as running tmux rejects with TmuxNotFoundError.
const c = new TmuxClient({ tmuxPath: '/nonexistent/tmux' });

describe('option scopes', () => {
  for (const scope of ['session', 'window', 'pane'] as OptionScope[]) {
    it(`refuses a ${scope} scope without a target`, async () => {
      await expect(c.setOption({ scope, name: 'x', value: '1' })).rejects.toThrow('needs a target');
      await expect(c.getOption(scope, undefined, 'x')).rejects.toThrow('needs a target');
    });
  }

  for (const scope of ['server', 'global'] as OptionScope[]) {
    it(`runs tmux for a ${scope} scope without a target`, async () => {
      await expect(c.getOption(scope, undefined, 'x')).rejects.toBeInstanceOf(TmuxNotFoundError);
    });
  }
});

describe('grouped view sessions', () => {
  it('tags the new view by its exact name, never by prefix', async () => {
    const client = new TmuxClient({ tmuxPath: '/nonexistent/tmux' });
    const run = vi.spyOn(client, 'run').mockResolvedValue('$9\n');
    expect(await client.newGroupedSession({ groupTarget: '$1', name: 'base-v' })).toBe('$9');
    const args = run.mock.calls[0][0];
    expect(args.slice(args.indexOf('set-option'))).toEqual(['set-option', '-t', '=base-v:', '@corral_view', '1']);
  });
});
