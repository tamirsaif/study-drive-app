import { describe, expect, it } from 'vitest';
import { BRIDGE_HEIGHT, bridgeHeight } from '../../src/sim/roads/bridges';
import { RoutePlanner } from '../../src/sim/routing/planner';
import { createRng } from '../../src/sim/rng';
import { poseAt } from '../../src/sim/vehicle/pose';
import { cityFor } from './cities';

describe('bridges', () => {
  it('rise smoothly from the road to full height and back down', () => {
    const length = 140;
    expect(bridgeHeight(0, length)).toBe(0);
    expect(bridgeHeight(length, length)).toBe(0);
    expect(bridgeHeight(length / 2, length)).toBeCloseTo(BRIDGE_HEIGHT);
    // No sudden steps anywhere: at most a few centimeters per 10 cm of road.
    for (let d = 0.1; d <= length; d += 0.1) {
      expect(Math.abs(bridgeHeight(d, length) - bridgeHeight(d - 0.1, length))).toBeLessThan(0.03);
    }
  });

  it('carry the car up and over, with the road height continuous along the route', () => {
    // Walk with a highway preference until the route crosses a bridge.
    const city = cityFor(2);
    const planner = new RoutePlanner(city, 'preferHighways', createRng(9));
    planner.startFromRandomSpot();
    let guard = 0;
    while (!planner.route.segments.some((s) => s.elevated) && guard++ < 5000)
      planner.extendRandom();
    const route = planner.route;
    const i = route.segments.findIndex((s) => s.elevated);
    expect(i).toBeGreaterThan(0);
    const seg = route.segments[i];
    if (!seg) throw new Error('no bridge');
    const start = route.startOf(i);
    expect(route.heightAt(start - 1)).toBe(0);
    expect(route.heightAt(start + seg.length / 2)).toBeGreaterThan(BRIDGE_HEIGHT * 0.9);
    let previous = route.heightAt(start - 5);
    for (let s = start - 5; s < start + seg.length + 5; s += 0.25) {
      const h = route.heightAt(s);
      expect(Math.abs(h - previous)).toBeLessThan(0.1);
      previous = h;
    }
    // The car leans nose-up climbing and nose-down coming down (a flyover stays flat
    // beside the highway before it climbs, see liftAt).
    expect(poseAt(route, start + seg.flatStart + 20, 10).pitch).toBeGreaterThan(0.01);
    expect(poseAt(route, start + seg.length - seg.flatEnd - 20, 10).pitch).toBeLessThan(-0.01);
  });
});
