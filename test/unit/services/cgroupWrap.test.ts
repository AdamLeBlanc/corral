import { describe, expect, it } from 'vitest';
import { newShellCommand, wrapInCgroup } from '../../../src/services/cgroupWrap';

describe('wrapInCgroup', () => {
  it('returns argv unchanged without a script', () => {
    expect(wrapInCgroup(undefined, 'id1', ['a', 'b'])).toEqual(['a', 'b']);
    expect(wrapInCgroup(undefined, 'id1', ['a', 'b'], { joinOnly: true, wait: true })).toEqual(['a', 'b']);
  });
  it('creates the scope by default, through /bin/sh', () => {
    expect(wrapInCgroup('/s/c.sh', 'id1', ['a', 'b'])).toEqual(['/bin/sh', '/s/c.sh', 'id1', '--', 'a', 'b']);
  });
  it('joins only when asked', () => {
    expect(wrapInCgroup('/s/c.sh', 'id1', ['a', 'b'], { joinOnly: true })).toEqual(['/bin/sh', '/s/c.sh', '--join-only', 'id1', '--', 'a', 'b']);
  });
  it('waits for the scope when asked', () => {
    expect(wrapInCgroup('/s/c.sh', 'id1', ['a'], { joinOnly: true, wait: true })).toEqual(['/bin/sh', '/s/c.sh', '--join-only', '--wait', 'id1', '--', 'a']);
  });
});

describe('newShellCommand', () => {
  it('is undefined without a script, an id or a recorded scope', () => {
    expect(newShellCommand(undefined, 'id1', '/cg/corral-id1.scope', '/bin/zsh')).toBeUndefined();
    expect(newShellCommand('/s/c.sh', undefined, '/cg/corral-id1.scope', '/bin/zsh')).toBeUndefined();
    expect(newShellCommand('/s/c.sh', 'id1', null, '/bin/zsh')).toBeUndefined();
    expect(newShellCommand('/s/c.sh', 'id1', '', '/bin/zsh')).toBeUndefined();
  });
  it('joins the session cgroup with a login shell, without waiting', () => {
    expect(newShellCommand('/s/c.sh', 'id1', '/cg/corral-id1.scope', '/bin/zsh')).toEqual(['/bin/sh', '/s/c.sh', '--join-only', 'id1', '--', '/bin/zsh', '-l']);
  });
});
