import type { City } from '../city/generateCity';
import { at, cross, distance, sub, type Polyline } from '../geometry';
import type { RoadGraph } from '../roads/types';

/** Normal cruising speed as a share of the speed limit. Leaves room to speed up when late. */
export const CRUISE_SHARE = 0.95;
/**
 * Sideways acceleration allowed in curves (m/s²). Still calm (a passenger barely
 * leans), but brisk enough that turns don't crawl.
 */
export const MAX_LATERAL_ACCEL = 3.5;
/** Firm braking used as a safety net for slower stretches ahead (m/s²). */
export const PLANNING_BRAKE = 1.8;
/** Normal, comfortable braking for turns ahead (m/s²). */
export const COMFORT_BRAKE = 1.2;
/** Acceleration assumed when estimating time lost after a slow turn (m/s²). */
const PLANNING_ACCEL = 1.5;

/**
 * Speeds for every edge and turn curve, worked out once per city.
 * `cruise` is how fast the car normally drives there; `max` is the hard cap
 * (speed limit, or less if the road bends tightly).
 */
export interface SpeedTable {
  edgeCruise: Float64Array;
  edgeMax: Float64Array;
  movementCruise: Float64Array;
  movementMax: Float64Array;
  /** Seconds lost braking into and speeding up out of each turn. */
  movementExtra: Float64Array;
}

export function buildSpeedTable(graph: RoadGraph): SpeedTable {
  const edgeMax = new Float64Array(graph.edges.length);
  const edgeCruise = new Float64Array(graph.edges.length);
  for (const e of graph.edges) {
    const bend = curveSpeed(minRadius(at(e.laneCenterlines, 0)));
    edgeMax[e.id] = Math.min(e.speedLimit, bend);
    edgeCruise[e.id] = Math.min(e.speedLimit * CRUISE_SHARE, bend);
  }
  const movementMax = new Float64Array(graph.movements.length);
  const movementCruise = new Float64Array(graph.movements.length);
  const movementExtra = new Float64Array(graph.movements.length);
  for (const m of graph.movements) {
    const bend = curveSpeed(minRadius(m.path));
    movementMax[m.id] = Math.min(edgeMax[m.fromEdge] ?? 0, edgeMax[m.toEdge] ?? 0, bend);
    movementCruise[m.id] = Math.min(edgeCruise[m.fromEdge] ?? 0, edgeCruise[m.toEdge] ?? 0, bend);
    const turn = movementCruise[m.id] as number;
    movementExtra[m.id] =
      speedChangeLoss(edgeCruise[m.fromEdge] ?? turn, turn, COMFORT_BRAKE) +
      speedChangeLoss(edgeCruise[m.toEdge] ?? turn, turn, PLANNING_ACCEL);
  }
  return { edgeCruise, edgeMax, movementCruise, movementMax, movementExtra };
}

/**
 * Extra seconds spent changing speed between `fast` and `slow` at `rate`, compared
 * with covering the same distance at `fast`: (fast − slow)² / (2 · fast · rate).
 */
export function speedChangeLoss(fast: number, slow: number, rate: number): number {
  if (fast <= slow) return 0;
  return ((fast - slow) * (fast - slow)) / (2 * fast * rate);
}

/** Expected time through a turn: its length at turn speed plus the speed-change loss. */
export function movementTime(speeds: SpeedTable, movementId: number, length: number): number {
  return (
    length / (speeds.movementCruise[movementId] ?? 1) + (speeds.movementExtra[movementId] ?? 0)
  );
}

/** Fastest speed that keeps sideways acceleration calm on a bend of this radius. */
export const curveSpeed = (radius: number): number => Math.sqrt(MAX_LATERAL_ACCEL * radius);

/**
 * Tightest bend along a polyline: the smallest circle through any three neighbouring
 * points. Infinity for a straight line. Points closer than MIN_STEP are skipped first:
 * cutting and offsetting polylines can leave near-duplicate points, and a wobble
 * between two points a few centimetres apart would look like a hairpin.
 */
export function minRadius(points: Polyline): number {
  const spaced: Polyline = [];
  for (const p of points) {
    const last = spaced[spaced.length - 1];
    if (!last || distance(last, p) >= MIN_STEP) spaced.push(p);
  }
  let min = Infinity;
  for (let i = 2; i < spaced.length; i++) {
    const a = at(spaced, i - 2);
    const b = at(spaced, i - 1);
    const c = at(spaced, i);
    const area2 = Math.abs(cross(sub(b, a), sub(c, a)));
    if (area2 < 1e-9) continue;
    min = Math.min(min, (distance(a, b) * distance(b, c) * distance(c, a)) / (2 * area2));
  }
  return min;
}

const MIN_STEP = 1;

const cache = new WeakMap<City, SpeedTable>();

/** The speed table for a city, built on first use. */
export function speedsFor(city: City): SpeedTable {
  let table = cache.get(city);
  if (!table) {
    table = buildSpeedTable(city.graph);
    cache.set(city, table);
  }
  return table;
}
