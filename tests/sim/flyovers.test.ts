import { describe, expect, it } from 'vitest';
import type { City } from '../../src/sim/city/generateCity';
import { baysideCity } from '../../src/sim/city/presets/bayside';
import {
  at,
  distance,
  pointAlong,
  polylineLength,
  type Polyline,
  type Vec2,
} from '../../src/sim/geometry';
import { liftAt, RAMP_DECK } from '../../src/sim/roads/bridges';
import { halfWidth } from '../../src/sim/roads/profiles';
import type { RoadEdge } from '../../src/sim/roads/types';
import { cityFor } from './cities';

/**
 * Flyover ramps cross the highway (and other ramps) on a bridge. Wherever a flyover's
 * deck, with the low wall along each edge, is beside or over a lane, it must be either
 * at road level (where it splits off or joins) or high enough for the tallest car (a
 * van) to drive underneath: never in between, where a car would drive through it.
 */

/** Half the widest car, mirrors included (m). */
const CAR_HALF = 1.05;
/** The tallest car (a van) plus a little air (m). */
const CAR_TOP = 2.4;
/** Below this height (m) the ramp still counts as being at road level. */
const AT_GRADE = 0.15;
/** Roads meet at a ramp junction; overlaps right next to one don't count. */
const NEAR_JUNCTION = 25;

interface Sample {
  pos: Vec2;
  height: number;
}

function along(line: Polyline, step: number, height: (d: number) => number): Sample[] {
  const len = polylineLength(line);
  const out: Sample[] = [];
  for (let s = 0; s <= len; s += step)
    out.push({ pos: pointAlong(line, s).pos, height: height(s) });
  return out;
}

function laneSamples(edge: RoadEdge): Sample[] {
  return edge.laneCenterlines.flatMap((line) => {
    const scaleToEdge = edge.length / polylineLength(line);
    return along(line, 2, (s) => liftAt(edge, s * scaleToEdge));
  });
}

/** Spots where a flyover's deck would cut through a car on another lane. */
function clashes(city: City): string[] {
  const { edges, nodes, movements } = city.graph;
  const lanes = [
    ...edges
      .filter((e) => e.type === 'highway' || e.type === 'ramp' || e.type === 'arterial')
      .map((e) => ({ id: `road ${e.id}`, edge: e.id, samples: laneSamples(e) })),
    ...movements.map((m) => ({
      id: `turn ${m.id}`,
      edge: -1,
      samples: along(m.path, 2, () => 0),
    })),
  ];
  const reach = halfWidth('ramp') + RAMP_DECK.ledge + CAR_HALF;
  const found: string[] = [];
  for (const fly of edges.filter((e) => e.type === 'ramp' && e.elevated)) {
    const junctions = [fly.from, fly.to]
      .filter((n) => at(nodes, n).kind === 'rampJunction')
      .map((n) => at(nodes, n).pos);
    // Only lanes passing near this flyover can touch it (keeps the test quick).
    const xs = fly.centerline.map((p) => p.x);
    const ys = fly.centerline.map((p) => p.y);
    const [minX, maxX] = [Math.min(...xs) - reach, Math.max(...xs) + reach];
    const [minY, maxY] = [Math.min(...ys) - reach, Math.max(...ys) + reach];
    const nearby = lanes
      .filter((lane) => lane.edge !== fly.id)
      .map((lane) => ({
        ...lane,
        samples: lane.samples.filter(
          (q) => q.pos.x >= minX && q.pos.x <= maxX && q.pos.y >= minY && q.pos.y <= maxY,
        ),
      }))
      .filter((lane) => lane.samples.length > 0);
    for (const p of along(fly.centerline, 1, (d) => liftAt(fly, d))) {
      if (p.height < AT_GRADE) continue;
      if (junctions.some((end) => distance(end, p.pos) < NEAR_JUNCTION)) continue;
      const bottom = p.height - RAMP_DECK.depth;
      const top = p.height + RAMP_DECK.wall;
      for (const lane of nearby) {
        const hit = lane.samples.find(
          (q) =>
            distance(p.pos, q.pos) < reach &&
            bottom < q.height + CAR_TOP &&
            top > q.height &&
            Math.abs(p.height - q.height) > AT_GRADE,
        );
        if (hit) {
          found.push(`ramp ${fly.id} at ${p.height.toFixed(1)} m over ${lane.id}`);
          break;
        }
      }
    }
  }
  return found;
}

describe('flyover ramps', () => {
  it.each([1, 7920, 'maple-42', 'study'])('never cut through traffic (seed %s)', (seed) => {
    expect(clashes(cityFor(seed))).toEqual([]);
  });

  it('never cut through traffic in Bayside', () => {
    expect(clashes(baysideCity())).toEqual([]);
  });

  it('stay at road level until they are clear of the highway, then climb', () => {
    const city = baysideCity();
    const flyovers = city.graph.edges.filter((e) => e.type === 'ramp' && e.elevated);
    expect(flyovers.length).toBeGreaterThan(0);
    for (const fly of flyovers) {
      // The end that touches the highway is flat for a while; the climb still
      // reaches full height somewhere in the middle.
      expect(Math.max(fly.flatStart, fly.flatEnd)).toBeGreaterThan(10);
      expect(liftAt(fly, fly.length / 2)).toBeGreaterThan(5);
    }
  });
});
