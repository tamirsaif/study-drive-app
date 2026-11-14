import { describe, expect, it } from 'vitest';
import { createRng } from '../../src/sim/rng';
import { blinkerLit, BLINK_PERIOD } from '../../src/sim/vehicle/signals';
import { Windshield } from '../../src/sim/weather/windshield';
import {
  MAX_WIPER_ANGLE,
  STROKE_TIME,
  sweptOver,
  WIPE_PERIOD,
  wiperAngle,
} from '../../src/sim/weather/wipers';

describe('wipers', () => {
  it('stay parked when off', () => {
    for (let t = 0; t < 10; t += 0.1) expect(wiperAngle(t, false)).toBe(0);
  });

  it('sweep smoothly up to the top and back, then rest', () => {
    expect(wiperAngle(0, true)).toBeCloseTo(0);
    expect(wiperAngle(STROKE_TIME, true)).toBeCloseTo(MAX_WIPER_ANGLE);
    expect(wiperAngle(2 * STROKE_TIME, true)).toBeCloseTo(0);
    expect(wiperAngle(WIPE_PERIOD - 0.1, true)).toBe(0);
    // No jumps between frames: the biggest step at 60 fps stays small.
    let prev = wiperAngle(0, true);
    for (let t = 1 / 60; t < 2 * WIPE_PERIOD; t += 1 / 60) {
      const a = wiperAngle(t, true);
      expect(Math.abs(a - prev)).toBeLessThan(0.1);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(MAX_WIPER_ANGLE + 1e-9);
      prev = a;
    }
  });

  it('clear points the blade passes over, and nothing out of reach', () => {
    // Straight up from the left pivot is inside the sweep.
    expect(sweptOver(-0.48, 0.4, 0, MAX_WIPER_ANGLE)).toBe(true);
    // Far above the blade's reach is never cleared.
    expect(sweptOver(-0.48, 0.8, 0, MAX_WIPER_ANGLE)).toBe(false);
    // A step that hasn't reached the point's direction yet doesn't clear it.
    expect(sweptOver(-0.48, 0.4, 0, 0.5)).toBe(false);
  });
});

describe('windshield drops', () => {
  const active = (w: Windshield): number => w.drops.filter((d) => d.age >= 0).length;

  it('build up in the rain and stay dry otherwise', () => {
    const dry = new Windshield(createRng('glass'));
    for (let i = 0; i < 60; i++) dry.update(1 / 30, 0, 0, 0);
    expect(active(dry)).toBe(0);

    const wet = new Windshield(createRng('glass'));
    for (let i = 0; i < 60; i++) wet.update(1 / 30, 1, 0, 0);
    expect(active(wet)).toBeGreaterThan(50);
    for (const d of wet.drops) {
      if (d.age < 0) continue;
      expect(Math.abs(d.u)).toBeLessThanOrEqual(0.72);
      expect(d.v).toBeGreaterThanOrEqual(0);
    }
  });

  it('are wiped away by a full sweep', () => {
    const w = new Windshield(createRng('glass'));
    for (let i = 0; i < 60; i++) w.update(1 / 30, 1, 0, 0);
    const before = active(w);
    // One frame with no new rain, in which the blades sweep all the way.
    w.update(1 / 30, 0, 0, MAX_WIPER_ANGLE);
    expect(active(w)).toBeLessThan(before * 0.5);
  });

  it('are the same for the same seed', () => {
    const a = new Windshield(createRng(7));
    const b = new Windshield(createRng(7));
    for (let i = 0; i < 30; i++) {
      a.update(1 / 30, 1, 0, 0);
      b.update(1 / 30, 1, 0, 0);
    }
    expect(a.drops).toEqual(b.drops);
  });
});

describe('turn-signal blinking', () => {
  it('lights for part of each cycle', () => {
    expect(blinkerLit(0.01)).toBe(true);
    expect(blinkerLit(BLINK_PERIOD * 0.9)).toBe(false);
    expect(blinkerLit(BLINK_PERIOD + 0.01)).toBe(true);
  });
});
