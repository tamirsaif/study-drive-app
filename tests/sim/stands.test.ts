import { describe, expect, it } from 'vitest';
import { generateCity, type City } from '../../src/sim/city/generateCity';
import { onLandmark } from '../../src/sim/city/landmarks';
import { baysideCity } from '../../src/sim/city/presets/bayside';
import type { Rect } from '../../src/sim/geometry';
import { cityFor } from './cities';

const cities: Array<[string, City]> = [
  ['random 1', cityFor(1)],
  ['random maple-42', cityFor('maple-42')],
  ['Bayside', baysideCity()],
];

const overlaps = (a: Rect, b: Rect): boolean =>
  a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

describe('street stands', () => {
  it.each(cities)('%s has a mix of stands, busiest downtown', (_, city) => {
    const kinds = new Set(city.stands.map((s) => s.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(8);
    const district = (blockId: number): string =>
      city.blocks.find((b) => b.id === blockId)?.district ?? '';
    const perBlock = (d: string): number => {
      const blocks = city.blocks.filter((b) => b.district === d && b.use === 'buildings');
      const n = city.stands.filter((s) => s.kind !== 'bin' && district(s.blockId) === d).length;
      return n / Math.max(1, blocks.length);
    };
    expect(perBlock('downtown')).toBeGreaterThan(perBlock('residential'));
    // Quiet suburban streets get nothing (their parks may still have an ice cream cart).
    const houses = new Set(
      city.blocks
        .filter((b) => b.district === 'suburban' && b.use === 'buildings')
        .map((b) => b.id),
    );
    expect(city.stands.filter((s) => houses.has(s.blockId))).toHaveLength(0);
  });

  it.each(cities)(
    '%s keeps stands on their lot, off the sidewalk, clear of buildings',
    (_, city) => {
      for (const s of city.stands) {
        const block = city.blocks.find((b) => b.id === s.blockId);
        expect(block).toBeDefined();
        const lot = block!.lot;
        // Inside the lot means off the sidewalk, so walkers never meet one.
        expect(s.footprint.minX).toBeGreaterThanOrEqual(lot.minX);
        expect(s.footprint.maxX).toBeLessThanOrEqual(lot.maxX);
        expect(s.footprint.minY).toBeGreaterThanOrEqual(lot.minY);
        expect(s.footprint.maxY).toBeLessThanOrEqual(lot.maxY);
        for (const b of city.buildings.filter((x) => x.blockId === s.blockId)) {
          expect(overlaps(s.footprint, b.footprint)).toBe(false);
        }
        for (const l of city.landmarks.filter((x) => x.blockId === s.blockId)) {
          expect(onLandmark(l, s.pos)).toBe(false);
        }
      }
    },
  );

  it.each(cities)('%s never puts two stands on top of each other', (_, city) => {
    city.stands.forEach((a, i) => {
      for (const b of city.stands.slice(i + 1))
        expect(overlaps(a.footprint, b.footprint)).toBe(false);
    });
  });

  it('faces every stand toward the street', () => {
    const city = cityFor(1);
    for (const s of city.stands) {
      const lot = city.blocks.find((b) => b.id === s.blockId)!.lot;
      // A step forward from the front takes you toward the nearest lot edge.
      const front = { x: s.pos.x + Math.cos(s.heading), y: s.pos.y + Math.sin(s.heading) };
      const edge = (p: { x: number; y: number }): number =>
        Math.min(p.x - lot.minX, lot.maxX - p.x, p.y - lot.minY, lot.maxY - p.y);
      expect(edge(front)).toBeLessThan(edge(s.pos));
    }
  });

  it('is the same every time for the same seed', () => {
    const a = generateCity('stands-seed').stands;
    const b = generateCity('stands-seed').stands;
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(20);
  });
});
