import { describe, expect, it } from 'vitest';
import { generateCity } from '../../src/sim/city/generateCity';
import { rectCenter, rectContains } from '../../src/sim/geometry';
import { cityFor, SEEDS } from './cities';

describe('generateCity', () => {
  it('builds the identical city from the same seed', () => {
    for (const seed of [1, 'maple-42']) {
      expect(generateCity(seed)).toEqual(generateCity(seed));
    }
  });

  it('builds different cities from different seeds', () => {
    const a = generateCity(1);
    const b = generateCity(2);
    expect(a.blocks.map((x) => x.bounds)).not.toEqual(b.blocks.map((x) => x.bounds));
  });

  it.each(SEEDS)('merges some blocks, and only into rectangles of up to 2×2 (seed %s)', (seed) => {
    const city = cityFor(seed);
    const merged = city.blocks.filter((b) => b.cells.c1 > b.cells.c0 || b.cells.r1 > b.cells.r0);
    expect(merged.length).toBeGreaterThanOrEqual(10);
    for (const b of merged) {
      expect(b.cells.c1 - b.cells.c0).toBeLessThanOrEqual(1);
      expect(b.cells.r1 - b.cells.r0).toBeLessThanOrEqual(1);
    }
    // Every grid cell belongs to exactly one block.
    const cells = city.blocks.reduce(
      (n, b) => n + (b.cells.c1 - b.cells.c0 + 1) * (b.cells.r1 - b.cells.r0 + 1),
      0,
    );
    expect(cells).toBe(city.config.cols * city.config.rows);
  });

  it.each(SEEDS)('lays out districts from downtown to suburbs (seed %s)', (seed) => {
    const city = cityFor(seed);
    const halfWidth = (city.bounds.maxX - city.bounds.minX) / 2;
    const downtown = city.blocks.filter((b) => b.district === 'downtown');
    expect(downtown.length).toBeGreaterThan(0);
    for (const b of downtown) {
      const c = rectCenter(b.bounds);
      expect(Math.hypot(c.x, c.y)).toBeLessThan(halfWidth * 0.45);
    }
    for (const district of ['commercial', 'residential', 'suburban'] as const) {
      expect(city.blocks.some((b) => b.district === district)).toBe(true);
    }
  });

  it.each(SEEDS)('has at least one park and the configured parking lots (seed %s)', (seed) => {
    const city = cityFor(seed);
    expect(city.blocks.filter((b) => b.use === 'park').length).toBeGreaterThanOrEqual(1);
    expect(city.blocks.filter((b) => b.use === 'parkingLot').length).toBe(city.config.parkingLots);
  });

  it.each(SEEDS)('keeps every block lot inside its street rectangle (seed %s)', (seed) => {
    for (const b of cityFor(seed).blocks) {
      expect(b.lot.minX).toBeGreaterThan(b.bounds.minX);
      expect(b.lot.maxX).toBeLessThan(b.bounds.maxX);
      expect(b.lot.minY).toBeGreaterThan(b.bounds.minY);
      expect(b.lot.maxY).toBeLessThan(b.bounds.maxY);
    }
  });

  it.each(SEEDS)('keeps every road inside the city bounds (seed %s)', (seed) => {
    const city = cityFor(seed);
    for (const edge of city.graph.edges) {
      for (const lane of edge.laneCenterlines) {
        for (const p of lane) expect(rectContains(city.bounds, p)).toBe(true);
      }
    }
  });
});
