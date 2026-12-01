import { describe, expect, it } from 'vitest';
import { nextViewName } from '../../../src/terminals/viewName';

describe('nextViewName', () => {
  it('starts at 1', () => expect(nextViewName([], 'api')).toBe('api-view-1'));
  it('picks the smallest free integer', () =>
    expect(nextViewName(['api-view-1', 'api-view-3'], 'api')).toBe('api-view-2'));
  it('ignores other bases', () => expect(nextViewName(['web-view-1'], 'api')).toBe('api-view-1'));
  it('sanitizes the base', () => expect(nextViewName([], 'a.b:c')).toBe('a-b-c-view-1'));
});
