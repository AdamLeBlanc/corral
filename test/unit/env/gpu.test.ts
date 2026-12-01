import { describe, expect, it } from 'vitest';
import { parseNvidiaSmi } from '../../../src/env/gpu';

describe('parseNvidiaSmi', () => {
  it('parses csv rows', () => {
    expect(parseNvidiaSmi('0, NVIDIA T600 Laptop GPU, 5, 4096\n1, RTX 4090, 100, 24564\n')).toEqual([
      { index: 0, name: 'NVIDIA T600 Laptop GPU', memUsedMiB: 5, memTotalMiB: 4096 },
      { index: 1, name: 'RTX 4090', memUsedMiB: 100, memTotalMiB: 24564 },
    ]);
  });
  it('returns [] for empty output', () => {
    expect(parseNvidiaSmi('')).toEqual([]);
  });
});
