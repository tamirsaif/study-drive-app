import type { CityConfig, Side } from '../city/config';
import { nodeKey, type StreetLayout } from '../city/layout';
import {
  add,
  at,
  cross,
  distance,
  normalize,
  pointAlong,
  polylineLength,
  rightOf,
  sampleCubicBezier,
  scale,
  slicePolyline,
  sub,
  vec,
  type Polyline,
  type Rect,
  type Vec2,
} from '../geometry';
import type { Rng } from '../rng';
import type { GraphBuilder } from './graphBuilder';
import { RAMP_DECK } from './bridges';
import { halfWidth, LANE_WIDTH, laneOffsets, PROFILES } from './profiles';
import type { RoadGraph, TurnKind } from './types';

/** The ramp junction sits this far inside the highway's centerline. */
const RAMP_JUNCTION_TO_HIGHWAY = 70;
/** Along-highway distance from the interchange to where its ramps leave or join. */
const NEAR_SIDE_RAMP_SPREAD = 70;
const FAR_SIDE_RAMP_SPREAD = 110;
/** Bezier handle lengths for the ramp curves. */
const RAMP_HIGHWAY_HANDLE = 45;
const RAMP_JUNCTION_HANDLE = 30;
const RAMP_SEGMENTS = 32;
/**
 * A flyover's shape, in meters along the highway from where it leaves: it is fully out
 * beside the road by FLYOVER_OUT_AT, and crosses over between FLYOVER_CROSS_END minus
 * FLYOVER_CROSS_LENGTH and FLYOVER_CROSS_END. The climb (45 m, see bridges.ts) starts
 * once it is clear of the lanes, so it is high enough by the time it crosses.
 */
const FLYOVER_OUT_AT = 42;
const FLYOVER_CROSS_END = 98;
const FLYOVER_CROSS_LENGTH = 30;
/** Running beside the highway, the flyover's centre sits this much past the clearance (m). */
const FLYOVER_BESIDE_MARGIN = 0.4;
/** Half the widest car, mirrors included (m). */
const CAR_HALF_WIDTH = 1.05;
const FLYOVER_SEGMENTS = 14;
/**
 * Arc corners are made of straight pieces about this long (m). The car's steering
 * smooths over 6 m (see vehicle/pose.ts), so pieces must be shorter than that or
 * the wheel turns and straightens again at each one.
 */
const CORNER_PIECE = 4;

export type { Side };

export interface Interchange {
  id: number;
  side: Side;
  /** The node on the outer city street where the arterial leaves the city. */
  cityNode: number;
  /** Where the arterial meets the four ramps. */
  rampJunction: number;
}

export interface HighwayMovementSpec {
  node: number;
  fromEdge: number;
  fromLane: number;
  toEdge: number;
  toLane: number;
  turn: TurnKind;
}

export interface Highway {
  /** The ring's centerline, closed, running counter-clockwise. */
  ring: Polyline;
  interchanges: Interchange[];
  /** Movements at merges and diverges, built once the lanes exist. */
  movementSpecs: HighwayMovementSpec[];
}

type Carriageway = 'ccw' | 'cw';

interface RampEvent {
  carriageway: Carriageway;
  s: number;
  kind: 'merge' | 'diverge';
  interchange: number;
  rampJunctionPos: Vec2;
  node: number;
  inEdge: number;
  outEdge: number;
}

/**
 * Adds a divided highway loop around the city with 4–6 interchanges.
 *
 * Each side of the highway is its own one-way loop of edges, cut wherever a ramp
 * leaves (diverge) or joins (merge). Each interchange has an arterial running out of
 * the city to a ramp junction, with an exit and an entry ramp for both directions.
 * Ramps to the far side cross over the near side, so they are marked elevated.
 */
export function addHighway(
  builder: GraphBuilder,
  layout: StreetLayout,
  latticeNodes: Map<string, number>,
  config: CityConfig,
  rng: Rng,
): Highway {
  const cityRect: Rect = {
    minX: at(layout.xs, 0),
    maxX: at(layout.xs, layout.cols),
    minY: at(layout.ys, 0),
    maxY: at(layout.ys, layout.rows),
  };
  const gapOf = (side: Side): number => config.highwayGaps?.[side] ?? config.highwayGap;
  const ring = roundedRectLoop(
    {
      minX: cityRect.minX - gapOf('west'),
      maxX: cityRect.maxX + gapOf('east'),
      minY: cityRect.minY - gapOf('south'),
      maxY: cityRect.maxY + gapOf('north'),
    },
    config.highwayCornerRadius,
  );
  const loopLength = polylineLength(ring);
  const lines: Record<Carriageway, Polyline> = { ccw: ring, cw: ring.slice().reverse() };

  const ends = chooseInterchangeEnds(layout, config, rng);
  const interchanges: Interchange[] = [];
  const events: RampEvent[] = [];

  for (const end of ends) {
    const cityNode = latticeNodes.get(nodeKey(end.i, end.j));
    if (cityNode === undefined) throw new Error('Interchange street end is missing');
    const cityPos = builder.node(cityNode).pos;
    const junctionPos = add(
      cityPos,
      scale(end.outward, gapOf(end.side) - RAMP_JUNCTION_TO_HIGHWAY),
    );
    const rampJunction = builder.addNode(junctionPos, 'rampJunction');
    // One of these roads can be a tall bridge (a ready-made city's skyline bridge).
    const bridge = config.bridge;
    const isBridge = bridge?.side === end.side && bridge.line === lineOf(end);
    builder.addRoad(
      cityNode,
      rampJunction,
      [cityPos, junctionPos],
      'arterial',
      isBridge,
      bridge?.peak,
    );
    const id = interchanges.length;
    interchanges.push({ id, side: end.side, cityNode, rampJunction });

    const sNear = projectOntoLoop(ring, junctionPos);
    for (const carriageway of ['ccw', 'cw'] as const) {
      const s = carriageway === 'ccw' ? sNear : loopLength - sNear;
      const spread =
        sideOfTravel(lines[carriageway], s, junctionPos) === 'right'
          ? NEAR_SIDE_RAMP_SPREAD
          : FAR_SIDE_RAMP_SPREAD;
      const base = { carriageway, interchange: id, rampJunctionPos: junctionPos };
      const wrap = (v: number): number => ((v % loopLength) + loopLength) % loopLength;
      events.push({
        ...base,
        kind: 'diverge',
        s: wrap(s - spread),
        node: -1,
        inEdge: -1,
        outEdge: -1,
      });
      events.push({
        ...base,
        kind: 'merge',
        s: wrap(s + spread),
        node: -1,
        inEdge: -1,
        outEdge: -1,
      });
    }
  }

  // Build each one-way side as a loop of edges between its ramp points.
  for (const carriageway of ['ccw', 'cw'] as const) {
    const line = lines[carriageway];
    const own = events.filter((e) => e.carriageway === carriageway).sort((a, b) => a.s - b.s);
    for (const e of own) e.node = builder.addNode(pointAlong(line, e.s).pos, e.kind);
    own.forEach((e, k) => {
      const next = at(own, (k + 1) % own.length);
      const edge = builder.addEdge(
        e.node,
        next.node,
        loopSlice(line, loopLength, e.s, next.s),
        'highway',
      );
      e.outEdge = edge;
      next.inEdge = edge;
    });
  }

  const movementSpecs: HighwayMovementSpec[] = [];
  const hwLanes = PROFILES.highway.lanes;
  const offsets = laneOffsets('highway');
  for (const e of events) {
    const line = lines[e.carriageway];
    const junction = interchanges[e.interchange]?.rampJunction as number;
    const { pos, dir } = pointAlong(line, e.s);
    const side = sideOfTravel(line, e.s, e.rampJunctionPos);
    // Ramps to the far side fly over the highway: they leave (or join) from the right
    // lane like any other ramp, climb beside the road, and cross it at full height.
    const elevated = side === 'left';
    const lane = 0;
    const lanePos = add(pos, scale(rightOf(dir), at(offsets, lane)));

    for (let i = 0; i < hwLanes; i++) {
      movementSpecs.push({
        node: e.node,
        fromEdge: e.inEdge,
        fromLane: i,
        toEdge: e.outEdge,
        toLane: i,
        turn: 'straight',
      });
    }

    if (e.kind === 'diverge') {
      const handleEnd = add(lanePos, scale(dir, RAMP_HIGHWAY_HANDLE));
      const arrive = normalize(sub(e.rampJunctionPos, handleEnd));
      const line = elevated
        ? flyoverLine(lanePos, dir, pos, e.rampJunctionPos)
        : sampleCubicBezier(
            [
              lanePos,
              handleEnd,
              sub(e.rampJunctionPos, scale(arrive, RAMP_JUNCTION_HANDLE)),
              e.rampJunctionPos,
            ],
            RAMP_SEGMENTS,
          );
      const ramp = builder.addRoad(e.node, junction, line, 'ramp', elevated);
      movementSpecs.push({
        node: e.node,
        fromEdge: e.inEdge,
        fromLane: lane,
        toEdge: ramp,
        toLane: 0,
        turn: 'right',
      });
    } else {
      const handleStart = sub(lanePos, scale(dir, RAMP_HIGHWAY_HANDLE));
      const leave = normalize(sub(handleStart, e.rampJunctionPos));
      // A joining flyover is a leaving one driven backwards.
      const line = elevated
        ? flyoverLine(lanePos, scale(dir, -1), pos, e.rampJunctionPos).reverse()
        : sampleCubicBezier(
            [
              e.rampJunctionPos,
              add(e.rampJunctionPos, scale(leave, RAMP_JUNCTION_HANDLE)),
              handleStart,
              lanePos,
            ],
            RAMP_SEGMENTS,
          );
      const ramp = builder.addRoad(junction, e.node, line, 'ramp', elevated);
      // Every ramp joins from the right, steering left onto the highway.
      movementSpecs.push({
        node: e.node,
        fromEdge: ramp,
        fromLane: 0,
        toEdge: e.outEdge,
        toLane: lane,
        turn: 'left',
      });
    }
  }

  return { ring, interchanges, movementSpecs };
}

interface StreetEnd {
  i: number;
  j: number;
  side: Side;
  outward: Vec2;
}

/**
 * Picks which arterial ends get an interchange: one on each side of the city, then a
 * few extra at random, for 4–6 in total.
 */
function chooseInterchangeEnds(layout: StreetLayout, config: CityConfig, rng: Rng): StreetEnd[] {
  const bySide: Record<Side, StreetEnd[]> = { south: [], east: [], north: [], west: [] };
  layout.verticalLines.forEach((type, i) => {
    if (type !== 'arterial') return;
    bySide.south.push({ i, j: 0, side: 'south', outward: vec(0, -1) });
    bySide.north.push({ i, j: layout.rows, side: 'north', outward: vec(0, 1) });
  });
  layout.horizontalLines.forEach((type, j) => {
    if (type !== 'arterial') return;
    bySide.west.push({ i: 0, j, side: 'west', outward: vec(-1, 0) });
    bySide.east.push({ i: layout.cols, j, side: 'east', outward: vec(1, 0) });
  });

  // A ready-made city names its interchanges; nothing is left to chance.
  if (config.interchangeLines) {
    const wanted = config.interchangeLines;
    return (['south', 'east', 'north', 'west'] as const).flatMap((side) =>
      bySide[side].filter((end) => wanted[side]?.includes(lineOf(end))),
    );
  }

  const chosen: StreetEnd[] = [];
  const spare: StreetEnd[] = [];
  for (const side of ['south', 'east', 'north', 'west'] as const) {
    const [first, ...rest] = rng.shuffle(bySide[side]);
    if (first) chosen.push(first);
    spare.push(...rest);
  }
  const total = rng.int(config.minInterchanges, config.maxInterchanges);
  chosen.push(...rng.shuffle(spare).slice(0, Math.max(0, total - chosen.length)));
  return chosen;
}

/** The grid line a street end belongs to: a column for north/south, a row for east/west. */
function lineOf(end: StreetEnd): number {
  return end.side === 'north' || end.side === 'south' ? end.i : end.j;
}

/**
 * The line of a flyover ramp, from the highway's right lane at `start` (heading `dir`,
 * beside `middle` on the highway's middle line) to a junction on the far side of the
 * highway. Waypoints, in meters along the highway and out to the side:
 * - it eases out beside the road at road level, until its deck is clear of the lanes
 *   (only then does it start to climb: see flyoverFlats);
 * - it runs on beside the road while it climbs;
 * - it crosses the whole highway only once it is high enough for any car, even a
 *   van, to pass underneath;
 * - it curves down on the far side into the junction.
 */
export function flyoverLine(start: Vec2, dir: Vec2, middle: Vec2, junction: Vec2): Polyline {
  // "Out" points away from the junction, to the side the ramp leaves on.
  const toJunction = sub(junction, middle);
  const right = rightOf(dir);
  const out = toJunction.x * right.x + toJunction.y * right.y > 0 ? scale(right, -1) : right;
  const point = (along: number, side: number): Vec2 =>
    add(middle, add(scale(dir, along), scale(out, side)));
  const ahead = Math.max(0, (junction.x - middle.x) * dir.x + (junction.y - middle.y) * dir.y);
  const crossEnd = Math.min(FLYOVER_CROSS_END, ahead - 12);
  const crossStart = crossEnd - FLYOVER_CROSS_LENGTH;
  const beside = flyoverClearance() + FLYOVER_BESIDE_MARGIN;
  const p1 = point(Math.min(FLYOVER_OUT_AT, crossStart - 10), beside);
  const p2 = point(crossStart, beside);
  const p3 = point(crossEnd, -beside);
  // Leave, run beside and start the crossing straight along the highway; then head
  // for the junction the way a driver would, aiming between where it came from and
  // where it is going.
  const tangents = [dir, dir, dir, normalize(sub(junction, p2)), normalize(sub(junction, p3))];
  return hermitePath([start, p1, p2, p3, junction], tangents);
}

/**
 * How far from the highway's middle line (m) a flyover's centre must be for its deck
 * to be clear of every car on the highway: the outer lane's edge, half a wide car
 * leaning over it, and half the deck.
 */
export function flyoverClearance(): number {
  const lanesEdge = PROFILES.highway.medianHalf + PROFILES.highway.lanes * LANE_WIDTH;
  return lanesEdge + CAR_HALF_WIDTH + halfWidth('ramp') + RAMP_DECK.ledge;
}

/**
 * The flat road at each end of each flyover: from the end that touches the highway,
 * up to where the deck is clear of the highway's lanes. Until then the ramp stays at
 * road level, so it never rises through a car still driving in the right lane.
 * Run after the graph is finished (the lines are trimmed by then).
 */
export function setFlyoverFlats(graph: RoadGraph, ring: Polyline): void {
  const clear = flyoverClearance();
  for (const edge of graph.edges) {
    if (edge.type !== 'ramp' || !edge.elevated) continue;
    const line = edge.centerline;
    const len = polylineLength(line);
    const flatFrom = (points: (d: number) => Vec2): number => {
      for (let d = 0; d < len / 2; d += 0.5) {
        if (distanceToPolyline(points(d), ring) >= clear) return d;
      }
      return 0;
    };
    edge.flatStart = flatFrom((d) => pointAlong(line, d).pos);
    edge.flatEnd = flatFrom((d) => pointAlong(line, len - d).pos);
  }
}

/** Shortest distance from p to a polyline. */
function distanceToPolyline(p: Vec2, line: Polyline): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = at(line, i - 1);
    const ab = sub(at(line, i), a);
    const len2 = ab.x * ab.x + ab.y * ab.y;
    const t =
      len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / len2)) : 0;
    best = Math.min(best, distance(p, add(a, scale(ab, t))));
  }
  return best;
}

/**
 * A smooth curve through `points`, leaving each one along its tangent. Each piece is
 * a cubic with handles a third of its length, so the heading never jumps.
 */
function hermitePath(points: Vec2[], tangents: Vec2[]): Polyline {
  const out: Polyline = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = at(points, i);
    const b = at(points, i + 1);
    const handle = distance(a, b) / 3;
    const piece = sampleCubicBezier(
      [a, add(a, scale(at(tangents, i), handle)), sub(b, scale(at(tangents, i + 1), handle)), b],
      FLYOVER_SEGMENTS,
    );
    out.push(...(i === 0 ? piece : piece.slice(1)));
  }
  return out;
}

/** Is `point` to the left or right of someone driving along `line` at distance s? */
function sideOfTravel(line: Polyline, s: number, point: Vec2): 'left' | 'right' {
  const { pos, dir } = pointAlong(line, s);
  return cross(dir, sub(point, pos)) > 0 ? 'left' : 'right';
}

/** Closed counter-clockwise loop around a rectangle, with circular corners. */
function roundedRectLoop(r: Rect, radius: number): Polyline {
  const corners: Array<[Vec2, number]> = [
    [vec(r.maxX - radius, r.minY + radius), -Math.PI / 2], // south-east
    [vec(r.maxX - radius, r.maxY - radius), 0], // north-east
    [vec(r.minX + radius, r.maxY - radius), Math.PI / 2], // north-west
    [vec(r.minX + radius, r.minY + radius), Math.PI], // south-west
  ];
  const points: Polyline = [vec(r.minX + radius, r.minY)];
  const pieces = Math.max(12, Math.ceil((radius * Math.PI) / 2 / CORNER_PIECE));
  for (const [centre, startAngle] of corners) {
    for (let k = 0; k <= pieces; k++) {
      const a = startAngle + (k / pieces) * (Math.PI / 2);
      points.push(add(centre, vec(Math.cos(a) * radius, Math.sin(a) * radius)));
    }
  }
  // The last arc already ends exactly at the start point, so the loop is closed.
  return points;
}

/** Distance along the loop to the point nearest `p`. */
function projectOntoLoop(loop: Polyline, p: Vec2): number {
  let best = Infinity;
  let bestS = 0;
  let travelled = 0;
  for (let k = 1; k < loop.length; k++) {
    const a = at(loop, k - 1);
    const b = at(loop, k);
    const seg = distance(a, b);
    const ab = sub(b, a);
    const t =
      seg === 0
        ? 0
        : Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / (seg * seg)));
    const d = distance(p, add(a, scale(ab, t)));
    if (d < best) {
      best = d;
      bestS = travelled + t * seg;
    }
    travelled += seg;
  }
  return bestS;
}

/** The stretch of a closed loop from s0 to s1, wrapping past the start if needed. */
function loopSlice(loop: Polyline, loopLength: number, s0: number, s1: number): Polyline {
  const end = s1 > s0 ? s1 : s1 + loopLength;
  return slicePolyline([...loop, ...loop.slice(1)], s0, end);
}
