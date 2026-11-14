import { describe, expect, it } from 'vitest';
import { at, distance, rectContains } from '../../src/sim/geometry';
import { CURB_CLEARANCE, CURB_SPOT_LENGTH } from '../../src/sim/roads/parking';
import { cityFor, SEEDS } from './cities';

describe.each(SEEDS)('parking (seed %s)', (seed) => {
  const city = cityFor(seed);
  const curb = city.parking.filter((s) => s.kind === 'curb');
  const lot = city.parking.filter((s) => s.kind === 'lot');

  it('has plenty of curb spots and lot spots', () => {
    expect(curb.length).toBeGreaterThan(200);
    expect(city.lots).toHaveLength(city.config.parkingLots);
    for (const l of city.lots) expect(l.spots.length).toBeGreaterThan(10);
    expect(lot.length).toBe(city.lots.reduce((n, l) => n + l.spots.length, 0));
  });

  it('puts curb spots on local streets, clear of intersections', () => {
    for (const s of curb) {
      const edge = at(city.graph.edges, s.edgeId);
      expect(edge.type).toBe('local');
      expect(s.offset).toBeGreaterThanOrEqual(CURB_CLEARANCE);
      expect(s.offset).toBeLessThanOrEqual(edge.length - CURB_CLEARANCE);
    }
  });

  it('never overlaps two spots', () => {
    const byEdge = new Map<number, number[]>();
    for (const s of curb) byEdge.set(s.edgeId, [...(byEdge.get(s.edgeId) ?? []), s.offset]);
    for (const offsets of byEdge.values()) {
      offsets.sort((a, b) => a - b);
      for (let k = 1; k < offsets.length; k++) {
        expect(at(offsets, k) - at(offsets, k - 1)).toBeGreaterThanOrEqual(CURB_SPOT_LENGTH - 1e-9);
      }
    }
    // Spots anywhere in the city keep a car-width apart. One assertion on the minimum
    // keeps this fast: there are over a million pairs.
    const all = city.parking;
    let closest = Infinity;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        closest = Math.min(closest, distance(at(all, i).pos, at(all, j).pos));
      }
    }
    expect(closest).toBeGreaterThan(2.5);
  });

  it('keeps lot spots inside their lot, reached from a city street', () => {
    for (const l of city.lots) {
      const block = at(city.blocks, l.blockId);
      expect(block.use).toBe('parkingLot');
      expect(['local', 'arterial']).toContain(at(city.graph.edges, l.edgeId).type);
      for (const id of l.spots)
        expect(rectContains(block.lot, at(city.parking, id).pos)).toBe(true);
    }
  });
});
