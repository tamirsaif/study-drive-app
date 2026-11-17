import { describe, expect, it } from 'vitest';
import type { City } from '../../src/sim/city/generateCity';
import { baysideCity } from '../../src/sim/city/presets/bayside';
import { at, distance, pointAlong, polylineLength, type Vec2 } from '../../src/sim/geometry';
import { bridgeHeight } from '../../src/sim/roads/bridges';
import type { RoadEdge } from '../../src/sim/roads/types';
import { cityFor } from './cities';

/**
 * Flyover ramps cross the highway (and other ramps) on a bridge. Wherever a flyover
 * passes over another lane, it must be either at road level (where it splits off or
 * joins) or high enough for cars to drive underneath: never in between, where cars
 * would drive through the deck.
 */

/** Two lanes this close (m, centre to centre) would have their cars touching. */
const TOUCHING = 2.6;
/** A deck this high (m) leaves room underneath for a car and the deck itself. */
const CLEARANCE = 5;
/** Below this height (m) the ramp still counts as being at road level. */
const AT_GRADE = 0.3;
/** Roads meet at their shared junctions; overlaps right next to one don't count. */
const NEAR_JUNCTION = 25;

interface Sample {
  pos: Vec2;
  height: number;
}

function samples(edge: RoadEdge, lane: number, step: number): Sample[] {
  const line = at(edge.laneCenterlines, lane);
  const len = polylineLength(line);
  const out: Sample[] = [];
  for (let s = 0; s <= len; s += step) {
    const d = (s / len) * edge.length;
    out.push({
      pos: pointAlong(line, s).pos,
      height: edge.elevated ? bridgeHeight(d, edge.length, edge.peak) : 0,
    });
  }
  return out;
}

/** Spots where a flyover would cut through a car on another lane. */
function clashes(city: City): string[] {
  const { edges, nodes } = city.graph;
  const others = edges.filter((e) => e.type === 'highway' || e.type === 'ramp');
  const otherSamples = others.map((e) =>
    Array.from({ length: e.lanes }, (_, lane) => samples(e, lane, 2)).flat(),
  );
  const found: string[] = [];
  for (const fly of edges.filter((e) => e.type === 'ramp' && e.elevated)) {
    const ends = [fly.from, fly.to].map((n) => at(nodes, n).pos);
    for (const p of samples(fly, 0, 2)) {
      if (p.height < AT_GRADE || p.height >= CLEARANCE) continue;
      if (ends.some((end) => distance(end, p.pos) < NEAR_JUNCTION)) continue;
      others.forEach((other, k) => {
        if (other.id === fly.id) return;
        for (const q of otherSamples[k] ?? []) {
          if (distance(p.pos, q.pos) > TOUCHING) continue;
          if (Math.abs(p.height - q.height) < AT_GRADE) continue;
          found.push(`ramp ${fly.id} at ${p.height.toFixed(1)} m over road ${other.id}`);
          return;
        }
      });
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
});
