import { describe, expect, it } from 'vitest';
import { at } from '../../../src/sim/geometry';
import { runTrip } from '../../../src/sim/trip/headless';
import { STEP, Trip } from '../../../src/sim/trip/trip';
import { cityFor } from '../cities';

const city = cityFor(3);
const base = { city, duration: 8 * 60, preference: 'normal' as const, traffic: 'heavy' as const };

describe('a trip in traffic', () => {
  it('finds every light green when it reaches it in the final minute', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const trip = new Trip({ ...base, seed });
      let checked = -1;
      for (let t = STEP; trip.phase !== 'parked' && t < base.duration + 60; t += STEP) {
        const before = trip.route.indexAt(trip.distance);
        trip.advanceTo(t);
        const index = trip.route.indexAt(trip.distance);
        if (trip.timeLeft > 60 || index === before || index === checked) continue;
        checked = index;
        const seg = at(trip.route.segments, index);
        if (seg.kind !== 'movement') continue;
        const m = at(city.graph.movements, seg.ref);
        const signal = trip.traffic?.signalOf(m.node);
        // It just drove onto the turn: its light must not be red.
        if (signal) expect(signal.colorFor(m.fromEdge)).not.toBe('red');
      }
      expect(Math.abs((trip.arrivalTime ?? Infinity) - base.duration)).toBeLessThanOrEqual(2);
    }
  });

  it('parks on time after a long hidden tab, and the traffic comes back', () => {
    const result = runTrip({ ...base, seed: 7, hiddenFrom: 30, hiddenUntil: 400 });
    expect(Math.abs(result.error)).toBeLessThanOrEqual(2);

    const trip = new Trip({ ...base, seed: 7 });
    trip.advanceTo(10);
    const started = performance.now();
    trip.advanceTo(300); // a long catch-up runs without the other cars...
    expect(performance.now() - started).toBeLessThan(500);
    expect(trip.traffic?.activeCount).toBe(0);
    trip.advanceTo(302); // ...and they are back right after.
    expect(trip.traffic?.activeCount).toBeGreaterThan(100);
  });

  it('stops at red lights, then catches up, in every traffic setting', () => {
    for (const traffic of ['off', 'light', 'heavy'] as const) {
      const r = runTrip({ ...base, traffic, seed: 11, duration: 10 * 60 });
      expect(r.stats.trafficStops).toBeGreaterThan(0);
      expect(Math.abs(r.error)).toBeLessThanOrEqual(2);
    }
  });

  it('is unchanged without traffic: no world, no lights, no traffic stops', () => {
    const trip = new Trip({ ...base, traffic: undefined, seed: 3 });
    expect(trip.traffic).toBeNull();
    trip.advanceTo(base.duration + 30);
    expect(trip.stats.trafficStops).toBe(0);
  });
});
