import { describe, expect, it } from 'vitest';
import { matchAdoptions } from '../../../src/terminals/adoption';

const s = (id: string, name: string, isView = false) => ({ id, name, isView });

describe('matchAdoptions', () => {
  const sessions = [s('$1', 'api'), s('$2', 'api-view-1', true), s('$3', 'orphan-view-1', true)];

  it('matches plain sessions by name', () => {
    expect(matchAdoptions(['tmux: api'], sessions)).toEqual([{ name: 'tmux: api', sessionId: '$1' }]);
  });
  it('adopts view sessions with their base', () => {
    expect(matchAdoptions(['tmux: api-view-1'], sessions)).toEqual([
      { name: 'tmux: api-view-1', sessionId: '$1', viewId: '$2' },
    ]);
  });
  it('adopts a view whose base is gone, with itself as session id', () => {
    expect(matchAdoptions(['tmux: orphan-view-1'], sessions)).toEqual([
      { name: 'tmux: orphan-view-1', sessionId: '$3', viewId: '$3' },
    ]);
  });
  it('skips names with no live session and non-tmux names', () => {
    expect(matchAdoptions(['tmux: gone', 'bash'], sessions)).toEqual([]);
  });
});
