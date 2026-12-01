import { describe, expect, it } from 'vitest';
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
