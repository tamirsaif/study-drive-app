import { describe, expect, it } from 'vitest';
import { createRng, hashString } from '../../src/sim/rng';

const draw = (seed: number | string, n = 50): number[] => {
  const rng = createRng(seed);
  return Array.from({ length: n }, () => rng.float());
};

describe('createRng', () => {
  it('gives the same sequence for the same seed', () => {
    expect(draw(42)).toEqual(draw(42));
    expect(draw('maple')).toEqual(draw('maple'));
  });

  it('gives different sequences for different seeds', () => {
    expect(draw(1)).not.toEqual(draw(2));
    expect(draw('a')).not.toEqual(draw('b'));
  });

  it('keeps float() in [0, 1)', () => {
    for (const v of draw(7, 10_000)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('includes both ends in int(min, max) and nothing outside', () => {
    const rng = createRng(3);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(rng.int(2, 5));
    expect([...seen].sort()).toEqual([2, 3, 4, 5]);
  });

  it('spreads values roughly evenly', () => {
    const buckets = new Array<number>(10).fill(0);
    for (const v of draw(99, 100_000)) buckets[Math.floor(v * 10)]! += 1;
    for (const count of buckets) expect(Math.abs(count - 10_000)).toBeLessThan(500);
  });

  it('shuffles without losing or duplicating items', () => {
    const items = Array.from({ length: 20 }, (_, i) => i);
    const shuffled = createRng(5).shuffle(items);
    expect(shuffled).not.toEqual(items);
    expect([...shuffled].sort((a, b) => a - b)).toEqual(items);
  });

  it('forks streams that depend only on the seed and the label', () => {
    const parent = createRng(10);
    const before = parent.fork('parking').float();
    parent.float();
    parent.float();
    expect(parent.fork('parking').float()).toBe(before);
    expect(createRng(10).fork('roads').float()).not.toBe(before);
  });

  it('hashes strings to stable 32-bit numbers', () => {
    expect(hashString('study')).toBe(hashString('study'));
    expect(hashString('study')).not.toBe(hashString('studz'));
    expect(hashString('study')).toBeLessThan(2 ** 32);
  });
});
