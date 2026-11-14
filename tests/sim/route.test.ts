import { describe, expect, it } from 'vitest';
import { at, distance } from '../../src/sim/geometry';
import { RoutePlanner } from '../../src/sim/routing/planner';
import type { Route } from '../../src/sim/routing/route';
import { createRng } from '../../src/sim/rng';
import { cityFor } from './cities';

const city = cityFor(2);

function plannedRoute(seed: number, budget: number): { planner: RoutePlanner; spotId: number } {
  const planner = new RoutePlanner(city, 'normal', createRng(seed));
  const start = planner.startFromRandomSpot();
  planner.extendAhead(0, 120);
  const spot = planner.planFinalLeg(budget, start.id);
  return { planner, spotId: spot.id };
}

function expectContinuous(route: Route): void {
  for (let i = 1; i < route.segments.length; i++) {
    const prev = at(route.segments, i - 1).path;
    const next = at(route.segments, i).path;
    expect(distance(at(prev, prev.length - 1), at(next, 0))).toBeLessThan(0.01);
  }
}

describe('route and planner', () => {
  it('builds one continuous path from a parking spot to another', () => {
    for (let seed = 0; seed < 10; seed++) {
      const { planner, spotId } = plannedRoute(seed, 200);
      const route = planner.route;
      expectContinuous(route);
      expect(at(route.segments, 0).kind).toBe('pullOut');
      const last = at(route.segments, route.segments.length - 1);
      expect(last.kind).toBe('pullIn');
      expect(last.ref).toBe(spotId);
      // The car ends exactly at the spot.
      expect(distance(route.sample(route.length).pos, at(city.parking, spotId).pos)).toBeLessThan(
        0.01,
      );
    }
  });

  it('chooses a spot whose expected time fits the budget', () => {
    for (const budget of [90, 200, 400]) {
      const planner = new RoutePlanner(city, 'normal', createRng(budget));
      const start = planner.startFromRandomSpot();
      const before = planner.route.nominalTime;
      planner.planFinalLeg(budget, start.id);
      const leg = planner.route.nominalTime - before;
      expect(Math.abs(leg - budget)).toBeLessThanOrEqual(Math.max(6, 0.04 * budget) + 1);
    }
  });

  it('samples positions smoothly and measures normal time consistently', () => {
    const { planner } = plannedRoute(3, 300);
    const route = planner.route;
    let last = route.sample(0).pos;
    for (let s = 0.5; s <= route.length; s += 0.5) {
      const pos = route.sample(s).pos;
      expect(distance(last, pos)).toBeLessThan(0.6);
      last = pos;
    }
    const mid = route.length / 2;
    expect(
      route.nominalTimeBetween(0, mid) + route.nominalTimeBetween(mid, route.length),
    ).toBeCloseTo(route.nominalTime, 6);
  });

  it('cuts back without changing anything before the cut point', () => {
    const { planner } = plannedRoute(4, 400);
    const route = planner.route;
    const before = route.segments.slice(0, 6).map((s) => s.path);
    expect(planner.cutBackTo(100, 60)).toBe(true);
    const kept = route.segments.length;
    expect(route.segments.slice(0, Math.min(6, kept - 1)).map((s) => s.path)).toEqual(
      before.slice(0, Math.min(6, kept - 1)),
    );
    // The road the cut ends on starts far enough ahead to change smoothly.
    expect(route.startOf(kept - 1)).toBeGreaterThanOrEqual(160);
    planner.planFinalLeg(200, -1);
    expectContinuous(route);
  });
});
