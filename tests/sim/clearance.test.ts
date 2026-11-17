import { describe, expect, it } from 'vitest';
import { occupiedSpots } from '../../src/sim/city/props';
import { angleDiff, at, rectContains } from '../../src/sim/geometry';
import { parkedFootprints, pathIsClear, rectanglesOverlap } from '../../src/sim/routing/clearance';
import { usableSpots } from '../../src/sim/routing/planner';
import { lotPath } from '../../src/sim/routing/route';
import { Trip } from '../../src/sim/trip/trip';
import { cityFor, SEEDS } from './cities';

describe('car footprints', () => {
  const car = { pos: { x: 0, y: 0 }, heading: 0, length: 4.7, width: 1.8 };

  it('overlap when they touch and not when apart', () => {
    expect(rectanglesOverlap(car, { ...car, pos: { x: 4, y: 0 } })).toBe(true);
    expect(rectanglesOverlap(car, { ...car, pos: { x: 5, y: 0 } })).toBe(false);
    expect(rectanglesOverlap(car, { ...car, pos: { x: 0, y: 2 } })).toBe(false);
  });

  it('account for rotation', () => {
    // Side by side 2.6 m apart: clear when parallel, touching when one is turned across.
    const beside = { ...car, pos: { x: 0, y: 2.6 } };
    expect(rectanglesOverlap(car, beside)).toBe(false);
    expect(rectanglesOverlap(car, { ...beside, heading: Math.PI / 2 })).toBe(true);
  });
});

describe.each(SEEDS.slice(0, 6))('parking without touching other cars (seed %s)', (seed) => {
  const city = cityFor(seed);
  const parked = parkedFootprints(city);
  const taken = occupiedSpots(city.props);
  const { startSpots, endSpots } = usableSpots(city);

  it('starts and ends only in free spots with a clear way in or out', () => {
    expect(startSpots.length).toBeGreaterThan(40);
    expect(endSpots.filter((s) => s.kind === 'curb').length).toBeGreaterThan(200);
    for (const s of [...startSpots, ...endSpots]) expect(taken.has(s.id)).toBe(false);
  });

  it('keeps some lot bays free and reachable', () => {
    for (const lot of city.lots) {
      const free = endSpots.filter((s) => s.lotId === lot.id);
      expect(free.length).toBeGreaterThan(20);
    }
  });

  it('drives whole trips without touching a parked car', () => {
    let lotTrips = 0;
    for (let k = 0; k < 12; k++) {
      const trip = new Trip({ city, duration: 300, preference: 'normal', seed: `${seed}-${k}` });
      trip.advanceTo(400);
      expect(trip.phase).toBe('parked');
      const route = trip.route;
      for (const seg of route.segments) {
        if (seg.kind === 'pullIn' || seg.kind === 'pullOut') {
          expect(pathIsClear(seg.path, parked)).toBe(true);
        }
      }
      const end = at(city.parking, at(route.segments, route.segments.length - 1).ref);
      // The car ends up in the spot, facing the way the spot faces.
      const final = route.sample(route.length);
      expect(Math.hypot(final.pos.x - end.pos.x, final.pos.y - end.pos.y)).toBeLessThan(0.05);
      expect(Math.abs(angleDiff(final.heading, end.heading))).toBeLessThan(0.1);
      if (end.kind === 'lot') lotTrips++;
    }
    // Some trips end in a lot, most at the curb.
    expect(lotTrips).toBeLessThan(10);
  });
});

describe('parking lots', () => {
  it('lay bays and aisles inside the lot, with gentle turns to most bays', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const city = cityFor(seed);
      for (const lot of city.lots) {
        const block = at(city.blocks, lot.blockId);
        expect(lot.aisles.length).toBeGreaterThan(1);
        for (const [a, b] of lot.aisles) {
          expect(rectContains(block.lot, a)).toBe(true);
          expect(rectContains(block.lot, b)).toBe(true);
        }
        const spots = lot.spots.map((id) => at(city.parking, id));
        const gentle = spots.filter((s) => lotPath(s).tightest >= 3.8);
        expect(gentle.length / spots.length).toBeGreaterThan(0.6);
      }
    }
  });

  it('end some trips in a lot bay', () => {
    // Across many trips the 30% chance comes up at least a few times.
    const city = cityFor(SEEDS[0] as number);
    let lot = 0;
    for (let k = 0; k < 30; k++) {
      const trip = new Trip({ city, duration: 300, preference: 'normal', seed: `lot-${k}` });
      trip.advanceTo(400);
      const end = at(city.parking, at(trip.route.segments, trip.route.segments.length - 1).ref);
      if (end.kind === 'lot') lot++;
    }
    expect(lot).toBeGreaterThan(2);
  });
});
