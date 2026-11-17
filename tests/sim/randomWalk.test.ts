import { describe, expect, it } from 'vitest';
import { at } from '../../src/sim/geometry';
import { RoutePlanner } from '../../src/sim/routing/planner';
import { RECENT_MEMORY, type RoutePreference } from '../../src/sim/routing/randomWalk';
import { createRng } from '../../src/sim/rng';
import { cityFor } from './cities';

const city = cityFor(3);

/** A long random walk; returns the edges driven, in order. */
function walk(preference: RoutePreference, seed: number, steps: number): number[] {
  const planner = new RoutePlanner(city, preference, createRng(seed));
  planner.startFromRandomSpot();
  for (let k = 0; k < steps; k++) planner.extendRandom();
  return planner.route.segments.filter((s) => s.kind === 'edge').map((s) => s.ref);
}

const street = (id: number): number => {
  const twin = at(city.graph.edges, id).twin;
  return twin === null ? id : Math.min(id, twin);
};

const highwayShare = (edges: number[]): number => {
  let total = 0;
  let highway = 0;
  for (const id of edges) {
    const e = at(city.graph.edges, id);
    total += e.length;
    if (e.type === 'highway') highway += e.length;
  }
  return highway / total;
};

describe('random walk', () => {
  it('gives the same walk for the same seed', () => {
    expect(walk('normal', 7, 300)).toEqual(walk('normal', 7, 300));
    expect(walk('normal', 7, 300)).not.toEqual(walk('normal', 8, 300));
  });

  it('rarely drives the same street twice in a short while', () => {
    const edges = walk('normal', 1, 2000).filter((id) => at(city.graph.edges, id).twin !== null);
    let repeats = 0;
    for (let k = 1; k < edges.length; k++) {
      const recent = edges.slice(Math.max(0, k - RECENT_MEMORY / 2), k).map(street);
      if (recent.includes(street(at(edges, k)))) repeats++;
    }
    expect(repeats / edges.length).toBeLessThan(0.1);
  });

  it('roams the whole city instead of circling one area', () => {
    // About an hour of driving. Some streets come round again, but most are new.
    for (const seed of [1, 2, 3]) {
      const edges = walk('normal', seed, 400).filter(
        (id) => at(city.graph.edges, id).twin !== null,
      );
      const streets = new Map<number, number>();
      for (const id of edges) streets.set(street(id), (streets.get(street(id)) ?? 0) + 1);
      expect(streets.size / edges.length).toBeGreaterThan(0.7);
      expect(Math.max(...streets.values())).toBeLessThanOrEqual(5);
    }
  });

  it('never uses the highway when avoiding highways', () => {
    for (const id of walk('avoidHighways', 2, 3000)) {
      expect(['local', 'arterial']).toContain(at(city.graph.edges, id).type);
    }
  });

  it('spends much more of the drive on the highway when preferring highways', () => {
    // Averaged over several walks, so one lucky route can't decide it.
    const average = (preference: RoutePreference): number =>
      [4, 5, 6, 7, 8].reduce((sum, seed) => sum + highwayShare(walk(preference, seed, 3000)), 0) /
      5;
    const normal = average('normal');
    const prefer = average('preferHighways');
    expect(prefer).toBeGreaterThan(normal * 2);
    // Flyover ramps are longer than the old ones, so a little more time is spent on ramps.
    expect(prefer).toBeGreaterThan(0.37);
  });
});
