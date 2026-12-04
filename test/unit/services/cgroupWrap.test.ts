import { describe, expect, it } from 'vitest';
import { newShellCommand, wrapInCgroup } from '../../../src/services/cgroupWrap';

describe('wrapInCgroup', () => {
  it('returns argv unchanged without a script', () => {
    expect(wrapInCgroup(undefined, 'id1', ['a', 'b'], false)).toEqual(['a', 'b']);
    expect(wrapInCgroup(undefined, 'id1', ['a', 'b'], true)).toEqual(['a', 'b']);
  });
  it('creates the scope by default', () => {
    expect(wrapInCgroup('/s/c.sh', 'id1', ['a', 'b'], false)).toEqual(['/s/c.sh', 'id1', '--', 'a', 'b']);
  });
  it('joins only when asked', () => {
    expect(wrapInCgroup('/s/c.sh', 'id1', ['a', 'b'], true)).toEqual(['/s/c.sh', '--join-only', 'id1', '--', 'a', 'b']);
  });
});

describe('newShellCommand', () => {
  it('is undefined without a script or an id', () => {
    expect(newShellCommand(undefined, 'id1', '/bin/zsh')).toBeUndefined();
    expect(newShellCommand('/s/c.sh', undefined, '/bin/zsh')).toBeUndefined();
  });
  it('joins the session cgroup with a login shell', () => {
    expect(newShellCommand('/s/c.sh', 'id1', '/bin/zsh')).toEqual(['/s/c.sh', '--join-only', 'id1', '--', '/bin/zsh', '-l']);
  });
});
