import {
  at,
  distance,
  pointAlong,
  polylineLength,
  slicePolyline,
  type Polyline,
} from '../../geometry';
import { bridgeHeight } from '../../roads/bridges';
import { halfWidth } from '../../roads/profiles';
import type { RoadGraph } from '../../roads/types';
import { surfaceAt, type Terrain } from './terrain';

/**
 * Bridge spans: every stretch of road that isn't over flat land. The road graph
 * doesn't know about water, so this walks along each road, finds the parts over the
 * sea or the river, and reports them. The renderer gives each span a deck, railings
 * and pillars.
 */

export type SpanKind =
  /** The highway crossing water on a long, low deck. */
  | 'causeway'
  /** A flat street bridge over the river. */
  | 'bridge'
  /** The tall arched bridge with towers and cables: the city's postcard view. */
  | 'skyline';

export interface BridgeSpan {
  kind: SpanKind;
  /** The middle line of the deck. */
  line: Polyline;
  /** Half the width of the road it carries (m). */
  halfWidth: number;
  length: number;
  /** Height in the middle (m); 0 for a flat deck. */
  peak: number;
}

/** A span carries on this far onto the land at each end (m), like a real abutment. */
const LANDING = 5;
const WALK_STEP = 2;

/** Height of the deck (m) at `d` meters along the span. */
export function spanHeight(span: BridgeSpan, d: number): number {
  return span.peak > 0 ? bridgeHeight(d, span.length, span.peak) : 0;
}

export function buildSpans(graph: RoadGraph, ring: Polyline, terrain: Terrain): BridgeSpan[] {
  const spans: BridgeSpan[] = [];
  // Both sides of the highway share the ring's middle line, so one deck carries both.
  // (The ring starts and ends on dry land, so no stretch of water wraps past its ends.)
  for (const line of overWater(ring, terrain)) {
    spans.push(flatSpan('causeway', line, halfWidth('highway')));
  }
  for (const edge of graph.edges) {
    if (edge.type === 'highway') continue;
    // A two-way street is two edges on the same middle line: count it once.
    if (edge.twin !== null && edge.twin < edge.id) continue;
    if (edge.elevated && edge.type === 'arterial') {
      spans.push({
        kind: 'skyline',
        line: edge.centerline,
        halfWidth: halfWidth(edge.type),
        length: edge.length,
        peak: edge.peak,
      });
      continue;
    }
    for (const line of overWater(edge.centerline, terrain)) {
      spans.push(flatSpan('bridge', line, halfWidth(edge.type)));
    }
  }
  return spans;
}

function flatSpan(kind: SpanKind, line: Polyline, half: number): BridgeSpan {
  return { kind, line, halfWidth: half, length: polylineLength(line), peak: 0 };
}

/** The parts of a line that are not over land, each with a short landing at both ends. */
function overWater(line: Polyline, terrain: Terrain): Polyline[] {
  const total = polylineLength(line);
  const runs: Array<[number, number]> = [];
  let start: number | null = null;
  for (let s = 0; s <= total; s += WALK_STEP) {
    const wet = surfaceAt(terrain, pointAlong(line, s).pos) !== 'land';
    if (wet && start === null) start = s;
    if (!wet && start !== null) {
      runs.push([start, s]);
      start = null;
    }
  }
  if (start !== null) runs.push([start, total]);
  return runs
    .map(([a, b]) => slicePolyline(line, Math.max(0, a - LANDING), Math.min(total, b + LANDING)))
    .filter((piece) => distance(at(piece, 0), at(piece, piece.length - 1)) > 1);
}
