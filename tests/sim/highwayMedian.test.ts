import { describe, expect, it } from 'vitest';
import type { City } from '../../src/sim/city/generateCity';
import { baysideCity } from '../../src/sim/city/presets/bayside';
import {
  distance,
  pointAlong,
  polylineLength,
  type Polyline,
  type Vec2,
} from '../../src/sim/geometry';
import { liftAt } from '../../src/sim/roads/bridges';
import { cityFor } from './cities';

/**
 * A concrete barrier runs down the middle of the highway, all the way round (drawn in
 * render/cityMesh.ts). Nothing a car drives at road level may cross it: no road, ramp
 * or turn comes within a car's half-width of it, unless it passes overhead on a bridge.
 */

/** Half the barrier's foot, plus half the widest car (m). */
const CLEAR = 0.32 + 1.05;
/** A ramp this high passes over the barrier (m). */
const OVERHEAD = 2.4;

function distanceToLine(p: Vec2, line: Polyline): number {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i] as Vec2;
    const b = line[i + 1] as Vec2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const k = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    best = Math.min(best, distance(p, { x: a.x + dx * k, y: a.y + dy * k }));
  }
  return best;
}

function crossings(city: City): string[] {
  const ring = city.highwayRing;
  const problems: string[] = [];
  const check = (label: string, line: Polyline, lift: (d: number) => number): void => {
    const len = polylineLength(line);
    for (let d = 0; d <= len; d += 1) {
      if (lift(d) >= OVERHEAD) continue;
      const p = pointAlong(line, d).pos;
      if (distanceToLine(p, ring) < CLEAR) {
        problems.push(`${label} at (${p.x.toFixed(1)}, ${p.y.toFixed(1)})`);
        return;
      }
    }
  };
  for (const edge of city.graph.edges) {
    if (edge.type === 'highway') continue;
    const scale = edge.length / Math.max(polylineLength(edge.centerline), 1e-6);
    check(`edge ${edge.id} (${edge.type})`, edge.centerline, (d) => liftAt(edge, d * scale));
  }
  for (const m of city.graph.movements) check(`turn ${m.id}`, m.path, () => 0);
  return problems;
}

describe('highway median barrier', () => {
  it.each([
    ['Bayside', baysideCity()],
    ['random 1', cityFor(1)],
    ['random maple-42', cityFor('maple-42')],
  ] as Array<[string, City]>)('%s: nothing at road level crosses the middle', (_, city) => {
    expect(crossings(city).slice(0, 5)).toEqual([]);
  });
});
