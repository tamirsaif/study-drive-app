import { describe, expect, it } from 'vitest';
import { at } from '../../src/sim/geometry';
import { aStar, pathTo, shortestTimesFrom } from '../../src/sim/routing/pathfinding';
import { filterFor } from '../../src/sim/routing/randomWalk';
import { speedsFor } from '../../src/sim/routing/speeds';
import { createRng } from '../../src/sim/rng';
import { cityFor } from './cities';

const city = cityFor(1);
const { graph } = city;
const speeds = speedsFor(city);
const avoid = filterFor(city, 'avoidHighways');

/** Random pairs of city-street edges. */
function pairs(count: number): Array<[number, number]> {
  const rng = createRng('pairs');
  const streets = graph.edges.filter((e) => avoid(e)).map((e) => e.id);
  return Array.from({ length: count }, () => [rng.pick(streets), rng.pick(streets)]);
}

/** Checks a list of movements really is a drivable path from `start` to `target`. */
function expectValidPath(movements: number[], start: number, target: number): void {
  expect(movements.length).toBeGreaterThan(0);
  expect(at(graph.movements, at(movements, 0)).fromEdge).toBe(start);
  expect(at(graph.movements, movements[movements.length - 1] as number).toEdge).toBe(target);
  for (let k = 1; k < movements.length; k++) {
    const prev = at(graph.movements, movements[k - 1] as number);
    const next = at(graph.movements, at(movements, k));
    expect(next.fromEdge).toBe(prev.toEdge);
    // No U-turns: never continue onto the twin of the road you were on.
    expect(at(graph.edges, prev.fromEdge).twin).not.toBe(prev.toEdge);
  }
}

describe('pathfinding', () => {
  it('A* finds the same shortest time as Dijkstra', () => {
    for (const [start, target] of pairs(40)) {
      const all = shortestTimesFrom(graph, speeds, start);
      const found = aStar(graph, speeds, start, target);
      expect(found).not.toBeNull();
      expect(found?.time).toBeCloseTo(all.time[target] as number, 9);
    }
  });

  it('returns drivable paths without U-turns', () => {
    for (const [start, target] of pairs(40)) {
      const found = aStar(graph, speeds, start, target);
      if (!found) throw new Error('no path');
      expectValidPath(found.movements, start, target);
      const all = shortestTimesFrom(graph, speeds, start);
      expectValidPath(pathTo(graph, all, target), start, target);
    }
  });

  it('with "avoid highways", reaches every city street without touching the highway', () => {
    const start = pairs(1)[0]?.[0] as number;
    const all = shortestTimesFrom(graph, speeds, start, avoid);
    for (const edge of graph.edges) {
      if (avoid(edge)) expect(all.time[edge.id]).toBeLessThan(Infinity);
      else expect(all.time[edge.id]).toBe(Infinity);
    }
    for (const [s, t] of pairs(20)) {
      const found = aStar(graph, speeds, s, t, avoid);
      for (const mid of found?.movements ?? []) {
        expect(avoid(at(graph.edges, at(graph.movements, mid).toEdge))).toBe(true);
      }
    }
  });

  it('never finds a slower route when the highway is allowed', () => {
    for (const [s, t] of pairs(30)) {
      const any = aStar(graph, speeds, s, t);
      const cityOnly = aStar(graph, speeds, s, t, avoid);
      expect(any?.time).toBeLessThanOrEqual((cityOnly?.time ?? Infinity) + 1e-9);
    }
  });

  it('can reach every highway edge from the city', () => {
    const start = pairs(1)[0]?.[0] as number;
    const all = shortestTimesFrom(graph, speeds, start);
    for (const edge of graph.edges) expect(all.time[edge.id]).toBeLessThan(Infinity);
  });
});
