import { describe, expect, it } from 'vitest';
import { at } from '../../src/sim/geometry';
import { runTrip } from '../../src/sim/trip/headless';
import { COMFORT_BRAKE } from '../../src/sim/routing/speeds';
import { Trip } from '../../src/sim/trip/trip';
import { cityFor } from './cities';

const city = cityFor(4);
const base = { city, duration: 25 * 60, preference: 'normal' as const, seed: 11 };

describe('Trip', () => {
  it('parks in a curb spot (not where it started) right when the timer ends', () => {
    const trip = new Trip(base);
    trip.advanceTo(base.duration + 60);
    expect(trip.phase).toBe('parked');
    expect(Math.abs((trip.arrivalTime ?? Infinity) - base.duration)).toBeLessThanOrEqual(2);
    const last = at(trip.route.segments, trip.route.segments.length - 1);
    expect(last.kind).toBe('pullIn');
    expect(trip.spot?.id).toBe(last.ref);
    expect(trip.spot?.id).not.toBe(trip.startSpot.id);
  });

  it('gives the identical trip for the same seed', () => {
    const a = runTrip(base);
    const b = runTrip(base);
    expect(a).toEqual(b);
    expect(runTrip({ ...base, seed: 12 }).distance).not.toBe(a.distance);
  });

  it('does not depend on the frame rate', () => {
    const reference = runTrip({ ...base, frameDt: 1 });
    for (const frameDt of [1 / 144, 1 / 60, 1 / 7, 2.5]) {
      const result = runTrip({ ...base, frameDt });
      expect(result.arrivalTime).toBe(reference.arrivalTime);
      expect(result.distance).toBe(reference.distance);
    }
  });

  it('catches up after a hidden tab and still arrives on time', () => {
    const reference = runTrip(base);
    const hidden = runTrip({ ...base, hiddenFrom: 600, hiddenUntil: 720 });
    expect(hidden.arrivalTime).toBe(reference.arrivalTime);
    const nearEnd = runTrip({
      ...base,
      hiddenFrom: base.duration - 200,
      hiddenUntil: base.duration - 80,
    });
    expect(nearEnd.arrivalTime).toBe(reference.arrivalTime);
  });

  it('draws the car smoothly at 60 fps, not in 0.2 s jumps', () => {
    // Simulate the real app: every frame, catch up to the clock, then ask where to draw.
    const trip = new Trip(base);
    const frame = 1 / 60;
    let previous = -1;
    const moves: number[] = [];
    for (let t = 100; t < 110; t += frame) {
      trip.advanceTo(t);
      const shown = trip.displayDistance(t);
      if (previous >= 0) moves.push(shown - previous);
      previous = shown;
    }
    expect(trip.speed).toBeGreaterThan(2);
    // A moving car must move on every frame, by about the same amount each time.
    for (const move of moves) {
      expect(move).toBeGreaterThan(0);
      expect(move).toBeLessThan(25 * frame); // never faster than 25 m/s
    }
    const sorted = [...moves].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] as number;
    expect(Math.max(...moves)).toBeLessThan(median * 2);
  });

  it('re-plans after a long early delay in a short trip and still lands on time', () => {
    const result = runTrip({
      ...base,
      duration: 6 * 60,
      delays: [{ at: 30, duration: 100 }],
    });
    expect(result.stats.delaysServed).toBe(1);
    expect(result.stats.replans).toBeGreaterThan(0);
    expect(Math.abs(result.error)).toBeLessThanOrEqual(2);
  });

  it('brakes for turns gently in every phase of the trip', () => {
    // Without forced stops, all braking is for turns and the final stop, which should
    // use comfortable braking. (A 0.2 s step can overshoot the curve by a little.)
    for (const seed of [1, 2, 3, 4, 5]) {
      const result = runTrip({ ...base, seed });
      expect(result.stats.maxDecel).toBeLessThanOrEqual(COMFORT_BRAKE * 1.15);
    }
  });

  it('works with every route preference', () => {
    for (const preference of ['normal', 'avoidHighways', 'preferHighways'] as const) {
      expect(Math.abs(runTrip({ ...base, preference }).error)).toBeLessThanOrEqual(2);
    }
  });

  it('rejects trips shorter than a minute', () => {
    expect(() => new Trip({ ...base, duration: 30 })).toThrow();
  });
});
