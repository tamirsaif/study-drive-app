import { describe, expect, it } from 'vitest';
import { buildBodyShape, PIECE } from '../../src/render/people/bodyShape';
import { lookFor } from '../../src/render/people/looks';

describe('people: body shapes', () => {
  it('keeps both levels of detail within their triangle budgets', () => {
    const near = buildBodyShape('near');
    const far = buildBodyShape('far');
    const tris = (g: typeof near): number => (g.index?.count ?? 0) / 3;
    expect(tris(near)).toBeLessThan(1900);
    expect(tris(far)).toBeLessThan(330);
    expect(tris(far)).toBeLessThan(tris(near) / 4);
  });

  it('tags every corner with a part, a region and a piece', () => {
    const shape = buildBodyShape('near');
    const tags = shape.getAttribute('aPart');
    const pieces = new Set<number>();
    for (let i = 0; i < tags.count; i++) {
      expect(tags.getX(i)).toBeGreaterThanOrEqual(0);
      expect(tags.getX(i)).toBeLessThanOrEqual(11);
      pieces.add(tags.getZ(i));
    }
    // Every optional piece exists in the detailed shape.
    for (const piece of Object.values(PIECE)) expect(pieces.has(piece)).toBe(true);
  });

  it('stands on the ground and is about 1.8 m tall', () => {
    const shape = buildBodyShape('near');
    const box = shape.boundingBox ?? (shape.computeBoundingBox(), shape.boundingBox);
    expect(box?.min.y).toBeGreaterThanOrEqual(-0.01);
    // The umbrella reaches above the head; the person alone is ~1.8 m.
    expect(box?.max.y).toBeGreaterThan(1.75);
  });
});

describe('people: looks', () => {
  const looks = Array.from({ length: 2000 }, (_, i) => lookFor((i * 2654435761) >>> 0, false));

  it('always gives the same person the same look', () => {
    expect(lookFor(123456, false)).toEqual(lookFor(123456, false));
  });

  it('dresses people in a real mix of clothes', () => {
    const count = (f: (l: (typeof looks)[number]) => boolean): number =>
      looks.filter(f).length / looks.length;
    expect(count((l) => l.fem > 0.5)).toBeGreaterThan(0.4);
    expect(count((l) => l.fem > 0.5)).toBeLessThan(0.6);
    for (let hair = 0; hair <= 5; hair++)
      expect(count((l) => l.hair === hair)).toBeGreaterThan(0.01);
    for (let top = 0; top <= 5; top++) expect(count((l) => l.top === top)).toBeGreaterThan(0.02);
    for (let bottom = 0; bottom <= 2; bottom++)
      expect(count((l) => l.bottom === bottom)).toBeGreaterThan(0.03);
    expect(new Set(looks.map((l) => l.topColor)).size).toBeGreaterThan(10);
    expect(new Set(looks.map((l) => l.skin)).size).toBeGreaterThan(6);
  });

  it('brings out umbrellas only in the rain', () => {
    expect(looks.some((l) => (l.extras & 4) !== 0)).toBe(false);
    const wet = looks.map((_, i) => lookFor((i * 2654435761) >>> 0, true));
    const share = wet.filter((l) => (l.extras & 4) !== 0).length / wet.length;
    expect(share).toBeGreaterThan(0.5);
  });

  it('never puts a skirt under a dress', () => {
    for (const l of looks) if (l.top === 5) expect(l.bottom).toBe(0);
  });
});
