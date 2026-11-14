import { describe, expect, it } from 'vitest';
import {
  ARRIVAL_DECEL,
  brakingCap,
  MAX_ACCEL,
  MAX_DECEL,
  neededPace,
  nextSpeed,
  PACING_DECEL,
  stopCurveSpeed,
  stopExtraTime,
} from '../../src/sim/pacing/controller';

describe('speed controller', () => {
  it('the final stop curve brakes at a constant rate and ends at zero', () => {
    expect(stopCurveSpeed(0)).toBe(0);
    for (const d of [1, 10, 100]) {
      expect(stopCurveSpeed(d) ** 2).toBeCloseTo(2 * ARRIVAL_DECEL * d, 9);
    }
  });

  it('works out the extra time of the final stop correctly', () => {
    // Integrate the time along the stop curve numerically and compare.
    const cruise = 10;
    const length = (cruise * cruise) / (2 * ARRIVAL_DECEL);
    let time = 0;
    const steps = 200_000;
    for (let k = 0; k < steps; k++) {
      const d = ((k + 0.5) / steps) * length;
      time += length / steps / Math.min(cruise, stopCurveSpeed(d));
    }
    expect(time - length / cruise).toBeCloseTo(stopExtraTime(cruise), 1);
  });

  it('measures pace as normal time over actual time', () => {
    expect(neededPace(90, 100)).toBeCloseTo(0.9);
    expect(neededPace(10, 0)).toBe(Infinity);
  });

  it('brakes early enough for slower stretches ahead', () => {
    // From the cap speed, braking at `brake` reaches `there` exactly at the distance.
    const v = brakingCap(5, 50, 1);
    expect((v * v - 25) / 2).toBeCloseTo(50, 9);
  });

  it('follows the pacing gently but obeys hard limits', () => {
    const dt = 0.2;
    expect(nextSpeed(10, 0, 20, dt)).toBeCloseTo(10 - PACING_DECEL * dt);
    expect(nextSpeed(10, 20, 20, dt)).toBeCloseTo(10 + MAX_ACCEL * dt);
    expect(nextSpeed(10, 20, 0, dt)).toBeCloseTo(10 - MAX_DECEL * dt);
    expect(nextSpeed(10, 20, 9.9, dt)).toBeCloseTo(9.9);
  });
});
