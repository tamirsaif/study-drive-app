import type { City } from '../city/generateCity';
import {
  add,
  at,
  distance,
  fromHeading,
  headingOf,
  pointAlong,
  polylineLength,
  rightOf,
  roundCorners,
  sampleCubicBezier,
  scale,
  slicePolyline,
  sub,
  type Polyline,
  type Vec2,
} from '../geometry';
import type { ParkingSpot, TurnKind } from '../roads/types';
import { liftAt } from '../roads/bridges';
import { movementTime, type SpeedTable } from './speeds';

/**
 * A route is the list of pieces the car drives, in order. The car's whole state is
 * "how far along the route am I", so its position and direction always come from
 * sampling these pieces. No physics engine is involved.
 */

export type SegmentKind = 'edge' | 'movement' | 'pullOut' | 'pullIn';

export interface RouteSegment {
  kind: SegmentKind;
  /** Edge id, movement id, or parking spot id, depending on the kind. */
  ref: number;
  path: Polyline;
  length: number;
  /** Normal driving speed on this piece (m/s). */
  cruise: number;
  /** Never drive faster than this here (m/s). */
  max: number;
  /** Expected time to drive this piece at normal pace, including slowing for turns. */
  time: number;
  /** Edge pieces only: the stretch of the edge driven, and the lanes at each end. */
  from: number;
  to: number;
  entryLane: number;
  /** null until the next turn is known (the lane to finish in depends on it). */
  exitLane: number | null;
  /** Which way this piece turns, for the turn signal (null on plain roads). */
  turn: TurnKind | null;
  /** A bridge: the road rises and falls along it (see bridgeHeight). */
  elevated: boolean;
  /** Height of that bridge in the middle (m); 0 when not elevated. */
  peak: number;
  /** The bridge's flat road at each end (m), see liftAt. */
  flatStart: number;
  flatEnd: number;
}

/** Length of the curve from a parking spot to the road and back. */
export const PULL_LENGTH = 12;
/** Pulling in ends, and pulling out starts, with this much straight driving (m). */
const SQUARE_LENGTH = 1.5;
/** Speed for pulling in and out of a spot. */
export const PULL_SPEED = 3;
/** Driving speed inside a parking lot: walking pace plus a little (m/s). */
export const LOT_SPEED = 3.5;
/** Turning radii in a lot (m): off the street, along the aisles, into the spot. */
const LOT_TURN_RADII = [6.5, 5, 5, 5, 5.5];
/** The turn signal for the lot's driveway stays on until this far into the drive (m). */
const LOT_SIGNAL_LENGTH = 14;
/** Resample edges every few meters so lane changes come out smooth. */
const EDGE_SAMPLE_STEP = 4;

export class Route {
  readonly segments: RouteSegment[] = [];
  /** Distance along the route where each segment starts. */
  private readonly starts: number[] = [];
  /** Nominal (normal-pace) time at which each segment starts. */
  private readonly times: number[] = [];
  /** Goes up on every change, so callers can tell when cached values are stale. */
  version = 0;

  get length(): number {
    const n = this.segments.length;
    return n === 0 ? 0 : at(this.starts, n - 1) + at(this.segments, n - 1).length;
  }

  /** Time to drive the whole route at normal pace. */
  get nominalTime(): number {
    const n = this.segments.length;
    if (n === 0) return 0;
    const last = at(this.segments, n - 1);
    return at(this.times, n - 1) + last.time;
  }

  get last(): RouteSegment | undefined {
    return this.segments[this.segments.length - 1];
  }

  startOf(index: number): number {
    return at(this.starts, index);
  }

  push(segment: RouteSegment): void {
    this.starts.push(this.length);
    this.times.push(this.nominalTime);
    this.segments.push(segment);
    this.version++;
  }

  /** Replaces the last segment (used when its exit lane or end point changes). */
  replaceLast(segment: RouteSegment): void {
    this.segments[this.segments.length - 1] = segment;
    this.version++;
  }

  /** Keeps only the first `count` segments. */
  truncate(count: number): void {
    this.segments.length = count;
    this.starts.length = count;
    this.times.length = count;
    this.version++;
  }

  /** Index of the segment containing distance s (clamped to the route). */
  indexAt(s: number): number {
    let lo = 0;
    let hi = this.segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (at(this.starts, mid) <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Position and heading at distance s along the route. */
  sample(s: number): { pos: Vec2; heading: number } {
    const i = this.indexAt(s);
    const { pos, dir } = pointAlong(at(this.segments, i).path, s - at(this.starts, i));
    return { pos, heading: headingOf(dir) };
  }

  /** Height of the road surface at distance s (m): zero except on bridges. */
  heightAt(s: number): number {
    const i = this.indexAt(s);
    const seg = at(this.segments, i);
    if (!seg.elevated) return 0;
    // Bridges are always driven end to end, so `from`/`to` span the whole edge.
    return liftAt({ ...seg, length: seg.to }, seg.from + (s - at(this.starts, i)));
  }

  /** Normal-pace time from the start of the route to distance s. */
  nominalTimeAt(s: number): number {
    if (this.segments.length === 0) return 0;
    const clamped = Math.min(Math.max(s, 0), this.length);
    const i = this.indexAt(clamped);
    const seg = at(this.segments, i);
    const share = seg.length > 0 ? (clamped - at(this.starts, i)) / seg.length : 0;
    return at(this.times, i) + share * seg.time;
  }

  nominalTimeBetween(s0: number, s1: number): number {
    return Math.max(0, this.nominalTimeAt(s1) - this.nominalTimeAt(s0));
  }
}

/**
 * The car's path along part of an edge, moving smoothly from one lane to another
 * if the next turn needs a different lane. The lane change happens in the middle
 * of the edge, eased in and out.
 */
export function edgeSegment(
  city: City,
  speeds: SpeedTable,
  edgeId: number,
  from: number,
  to: number,
  entryLane: number,
  exitLane: number | null,
): RouteSegment {
  const edge = at(city.graph.edges, edgeId);
  const offsetIn = at(edge.laneOffsets, entryLane);
  const offsetOut = at(edge.laneOffsets, exitLane ?? entryLane);
  const path: Polyline = [];
  const steps = Math.max(1, Math.ceil((to - from) / EDGE_SAMPLE_STEP));
  for (let k = 0; k <= steps; k++) {
    const s = from + ((to - from) * k) / steps;
    const { pos, dir } = pointAlong(edge.centerline, s);
    const t = Math.min(1, Math.max(0, (s / edge.length - 0.25) / 0.5));
    const eased = t * t * (3 - 2 * t);
    path.push(add(pos, scale(rightOf(dir), offsetIn + (offsetOut - offsetIn) * eased)));
  }
  const length = polylineLength(path);
  const cruise = speeds.edgeCruise[edgeId] ?? 1;
  return {
    kind: 'edge',
    ref: edgeId,
    path,
    length,
    cruise,
    time: length / cruise,
    max: speeds.edgeMax[edgeId] ?? 1,
    from,
    to,
    entryLane,
    exitLane,
    turn: null,
    elevated: edge.elevated,
    peak: edge.peak,
    flatStart: edge.flatStart,
    flatEnd: edge.flatEnd,
  };
}

export function movementSegment(city: City, speeds: SpeedTable, movementId: number): RouteSegment {
  const m = at(city.graph.movements, movementId);
  return {
    kind: 'movement',
    ref: movementId,
    path: m.path,
    length: m.length,
    cruise: speeds.movementCruise[movementId] ?? 1,
    time: movementTime(speeds, movementId, m.length),
    max: speeds.movementMax[movementId] ?? 1,
    from: 0,
    to: m.length,
    entryLane: m.fromLane,
    exitLane: m.toLane,
    turn: m.turn,
    elevated: false,
    peak: 0,
    flatStart: 0,
    flatEnd: 0,
  };
}

/** Curve from a parked spot out into the curb lane, PULL_LENGTH further along. */
export function pullOutSegment(city: City, spot: ParkingSpot): RouteSegment {
  const lane = at(at(city.graph.edges, spot.edgeId).laneCenterlines, 0);
  const end = pointAlong(lane, spot.offset + PULL_LENGTH);
  return pullSegment('pullOut', spot.id, spot.pos, fromHeading(spot.heading), end.pos, end.dir);
}

/**
 * Where the car leaves the street lane to park: PULL_LENGTH before a curb spot, or
 * where the turn into a lot's driveway starts (meters along the spot's edge).
 */
export const leavesLaneAt = (spot: ParkingSpot): number =>
  spot.approach ? spot.offset : spot.offset - PULL_LENGTH;

/**
 * The pieces that take the car from the street lane into the spot. A curb spot is one
 * gentle curve. A lot spot is two: the turn into the driveway (signalling right),
 * then the slow drive along the aisles and into the bay.
 */
export function parkSegments(city: City, spot: ParkingSpot): RouteSegment[] {
  if (!spot.approach) return [pullInSegment(city, spot)];
  const { path } = lotPath(spot);
  const total = polylineLength(path);
  const cut = Math.min(LOT_SIGNAL_LENGTH, total / 2);
  return [
    lotSegment(spot.id, slicePolyline(path, 0, cut), 'right', false),
    lotSegment(spot.id, slicePolyline(path, cut, total), null, true),
  ];
}

/** The smooth drive into a lot spot, and the tightest turn on it (m). */
export function lotPath(spot: ParkingSpot): { path: Polyline; tightest: number } {
  if (!spot.approach) throw new Error('Not a lot spot');
  return roundCorners(spot.approach, LOT_TURN_RADII);
}

function lotSegment(
  spotId: number,
  path: Polyline,
  turn: TurnKind | null,
  stops: boolean,
): RouteSegment {
  const length = polylineLength(path);
  return {
    kind: 'pullIn',
    ref: spotId,
    path,
    length,
    cruise: LOT_SPEED,
    // The last piece ends at rest, which adds about v / (2a) over driving through.
    time: length / LOT_SPEED + (stops ? LOT_SPEED / 2 : 0),
    max: LOT_SPEED + 1,
    from: 0,
    to: length,
    entryLane: 0,
    exitLane: 0,
    turn,
    elevated: false,
    peak: 0,
    flatStart: 0,
    flatEnd: 0,
  };
}

/** Curve from the curb lane into the spot, starting PULL_LENGTH before it. */
export function pullInSegment(city: City, spot: ParkingSpot): RouteSegment {
  const lane = at(at(city.graph.edges, spot.edgeId).laneCenterlines, 0);
  const start = pointAlong(lane, spot.offset - PULL_LENGTH);
  return pullSegment('pullIn', spot.id, start.pos, start.dir, spot.pos, fromHeading(spot.heading));
}

function pullSegment(
  kind: 'pullOut' | 'pullIn',
  spotId: number,
  a: Vec2,
  dirA: Vec2,
  b: Vec2,
  dirB: Vec2,
): RouteSegment {
  // The spot end is a short straight piece, so the car stands square in its spot.
  const spotEnd = kind === 'pullIn' ? b : a;
  const spotDir = kind === 'pullIn' ? dirB : dirA;
  const straight = scale(spotDir, kind === 'pullIn' ? -SQUARE_LENGTH : SQUARE_LENGTH);
  const [p, q] = kind === 'pullIn' ? [a, add(b, straight)] : [add(a, straight), b];
  const handle = distance(p, q) * 0.4;
  const curve = sampleCubicBezier(
    [p, add(p, scale(dirA, handle)), sub(q, scale(dirB, handle)), q],
    10,
  );
  const path = kind === 'pullIn' ? [...curve, spotEnd] : [spotEnd, ...curve];
  const length = polylineLength(path);
  return {
    kind,
    ref: spotId,
    path,
    length,
    cruise: PULL_SPEED,
    // Starting from or stopping at rest adds about v / (2a) over driving at PULL_SPEED.
    time: length / PULL_SPEED + PULL_SPEED / 2,
    max: PULL_SPEED + 1,
    from: 0,
    to: length,
    entryLane: 0,
    exitLane: 0,
    // Pulling out from the right-hand curb means steering left into traffic, and back.
    turn: kind === 'pullOut' ? 'left' : 'right',
    elevated: false,
    peak: 0,
    flatStart: 0,
    flatEnd: 0,
  };
}
