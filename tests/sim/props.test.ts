import { describe, expect, it } from 'vitest';
import { occupiedSpots } from '../../src/sim/city/props';
import { distance, rectContains, type Rect } from '../../src/sim/geometry';
import { SIDEWALK_WIDTH } from '../../src/sim/roads/profiles';
import { Trip } from '../../src/sim/trip/trip';
import { cityFor, SEEDS } from './cities';

const grow = (r: Rect, by: number): Rect => ({
  minX: r.minX - by,
  maxX: r.maxX + by,
  minY: r.minY - by,
  maxY: r.maxY + by,
});

describe.each(SEEDS.slice(0, 5))('props (seed %s)', (seed) => {
  const city = cityFor(seed);
  const { trees, lights, parkedCars } = city.props;
  // The ground of a block: its lot plus the sidewalk around it. Anything outside is road.
  const blockGround = city.blocks.map((b) => grow(b.lot, SIDEWALK_WIDTH + 0.01));
  const onABlock = (p: { x: number; y: number }) => blockGround.some((r) => rectContains(r, p));

  it('has plenty of trees, lights and parked cars', () => {
    expect(trees.length).toBeGreaterThan(100);
    expect(lights.length).toBeGreaterThan(500);
    expect(parkedCars.length).toBeGreaterThan(100);
  });

  it('never puts a tree or a streetlight in the road', () => {
    for (const t of trees) expect(onABlock(t.pos)).toBe(true);
    for (const l of lights) expect(onABlock(l.pos)).toBe(true);
  });

  it('puts streetlights on the sidewalk, not inside the lots', () => {
    for (const l of lights) {
      const inLot = city.blocks.some((b) => rectContains(grow(b.lot, -0.01), l.pos));
      expect(inLot).toBe(false);
    }
  });

  it('keeps street trees clear of streetlights', () => {
    const streetTrees = trees.filter(
      (t) => !city.blocks.some((b) => b.use === 'park' && rectContains(b.lot, t.pos)),
    );
    expect(streetTrees.length).toBeGreaterThan(0);
    // One assertion on the closest pair: millions of separate expect() calls would be
    // slow enough to hit the 5 s test time limit on CI machines.
    let closest = Infinity;
    for (const t of streetTrees) {
      for (const l of lights) closest = Math.min(closest, distance(t.pos, l.pos));
    }
    expect(closest).toBeGreaterThanOrEqual(4 - 1e-9);
  });

  it('parks each parked car in its own real spot', () => {
    const ids = parkedCars.map((c) => c.spotId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of parkedCars) expect(city.parking[c.spotId]?.pos).toEqual(c.pos);
  });
});

describe('trips and parked cars', () => {
  it('never start or end in a spot with a parked car', () => {
    const city = cityFor(1);
    const taken = occupiedSpots(city.props);
    for (let seed = 0; seed < 15; seed++) {
      const trip = new Trip({ city, duration: 300, preference: 'normal', seed });
      trip.advanceTo(320);
      expect(taken.has(trip.startSpot.id)).toBe(false);
      expect(trip.spot && taken.has(trip.spot.id)).toBe(false);
    }
  });
});
