import { describe, expect, it } from 'vitest';
import { TripClock } from '../../src/sim/trip/clock';

describe('TripClock', () => {
  it('counts seconds from the start', () => {
    const clock = new TripClock();
    expect(clock.elapsed(5000)).toBe(0);
    clock.start(1000);
    expect(clock.elapsed(3500)).toBe(2.5);
  });

  it('freezes while paused and continues from the same point', () => {
    const clock = new TripClock();
    clock.start(0);
    clock.pause(10_000);
    expect(clock.paused).toBe(true);
    expect(clock.elapsed(60_000)).toBe(10);
    clock.resume(60_000);
    expect(clock.elapsed(61_000)).toBe(11);
  });

  it('ignores a second pause and a resume without a pause', () => {
    const clock = new TripClock();
    clock.start(0);
    clock.resume(1000);
    clock.pause(2000);
    clock.pause(5000);
    clock.resume(7000);
    expect(clock.elapsed(8000)).toBe(3);
  });
});
