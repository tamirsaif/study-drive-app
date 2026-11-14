import { describe, expect, it } from 'vitest';
import { at, distance } from '../../../src/sim/geometry';
import { junctionsFor } from '../../../src/sim/traffic/junctions';
import { TRAFFIC_CONFIG } from '../../../src/sim/traffic/levels';
import { CAR_LENGTH } from '../../../src/sim/traffic/tracks';
import { AI_MAX_DECEL, DESPAWN_AHEAD } from '../../../src/sim/traffic/world';
import { STEP, Trip } from '../../../src/sim/trip/trip';
import { cityFor } from '../cities';

const city = cityFor(3);
const junctions = junctionsFor(city);

/** A heavy-traffic trip, observed after every step with `check`. */
function watch(seconds: number, check: (trip: Trip) => void, seed = 5): Trip {
  const trip = new Trip({ city, duration: 600, preference: 'normal', seed, traffic: 'heavy' });
  for (let t = STEP; t <= seconds + 1e-9; t += STEP) {
    trip.advanceTo(t);
    check(trip);
  }
  return trip;
}

describe('TrafficWorld', () => {
  it('fills its pool around the player and never exceeds it', () => {
    let most = 0;
    const trip = watch(120, (trip) => {
      most = Math.max(most, trip.traffic?.activeCount ?? 0);
    });
    expect(most).toBeLessThanOrEqual(TRAFFIC_CONFIG.heavy.cars);
    expect(trip.traffic?.activeCount).toBeGreaterThan(TRAFFIC_CONFIG.heavy.cars * 0.8);
  });

  it('has lights but no cars when traffic is off', () => {
    const trip = new Trip({ city, duration: 600, preference: 'normal', seed: 5, traffic: 'off' });
    trip.advanceTo(60);
    expect(trip.traffic?.activeCount).toBe(0);
    expect(trip.traffic?.signals.length).toBeGreaterThan(20);
  });

  it('recycles cars that are far away, keeping traffic near the player', () => {
    watch(240, (trip) => {
      const world = trip.traffic!;
      if (Math.round(trip.time / STEP) % 25 !== 0) return;
      const me = trip.route.sample(trip.distance).pos;
      for (const car of world.cars) {
        if (!car.active) continue;
        // Cars are checked once a second, and can drive a little further meanwhile.
        expect(distance(world.tracks.approxPos(car.track, car.u), me)).toBeLessThan(
          DESPAWN_AHEAD + 60,
        );
      }
    });
  });

  it('never lets two cars overlap in a lane, and never brakes harder than its limit', () => {
    watch(300, (trip) => {
      const byTrack = new Map<number, number[]>();
      for (const car of trip.traffic!.cars) {
        if (!car.active) continue;
        expect(car.accel).toBeGreaterThanOrEqual(-AI_MAX_DECEL - 1e-9);
        const list = byTrack.get(car.track) ?? [];
        list.push(car.u);
        byTrack.set(car.track, list);
      }
      for (const list of byTrack.values()) {
        list.sort((a, b) => a - b);
        for (let i = 1; i < list.length; i++) {
          expect(at(list, i) - at(list, i - 1)).toBeGreaterThan(CAR_LENGTH * 0.9);
        }
      }
    });
  });

  it('never has cars on two crossing turns at the same time', () => {
    watch(300, (trip) => {
      const world = trip.traffic!;
      const busy = new Set<number>();
      for (const car of world.cars) {
        const t = world.tracks.get(car.track);
        if (car.active && t.kind === 'movement') busy.add(t.movement);
      }
      for (const m of busy) {
        for (const c of junctions.crosses[m] ?? []) expect(busy.has(c)).toBe(false);
      }
    });
  });

  it('keeps traffic flowing (no gridlock)', () => {
    let moving = 0;
    let total = 0;
    watch(300, (trip) => {
      for (const car of trip.traffic!.cars) {
        if (!car.active) continue;
        total++;
        if (car.v > 1) moving++;
      }
    });
    expect(moving / total).toBeGreaterThan(0.6);
  });

  it('gives the same traffic for the same seed', () => {
    const snapshot = (trip: Trip) =>
      trip.traffic!.cars.map((c) => [c.active, c.track, c.u.toFixed(6), c.v.toFixed(6)]);
    const a = watch(60, () => undefined, 9);
    const b = watch(60, () => undefined, 9);
    expect(snapshot(a)).toEqual(snapshot(b));
    expect(snapshot(watch(60, () => undefined, 10))).not.toEqual(snapshot(a));
  });
});
