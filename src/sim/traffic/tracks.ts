import type { City } from '../city/generateCity';
import {
  angleDiff,
  at,
  lerp,
  pointAlong,
  polylineLength,
  type Polyline,
  type Vec2,
} from '../geometry';
import { bridgeHeight } from '../roads/bridges';

/**
 * Tracks: the one-dimensional "rails" traffic drives on.
 *
 * Each lane of each edge is a track, and so is each turn curve (movement) through an
 * intersection. A car's whole position is just (track, u): which rail, and how many
 * meters along it. Following, queueing and stopping at lights all happen in these
 * 1D coordinates; 2D positions are only worked out for drawing and for distances.
 *
 * On edges, u uses the same convention as the player's route: meters along the edge,
 * 0 to edge.length (which is measured along the curb lane).
 */

/** Length of every car, bumper to bumper (m). Matches the drawn car body. */
export const CAR_LENGTH = 4.5;
/** Spacing of the coarse position samples used for distance checks (m). */
const SAMPLE_STEP = 20;
/** Turn curves are short and bent, so they are sampled more finely. */
const TURN_SAMPLE_STEP = 3;

export type TrackKind = 'lane' | 'movement';

export interface Track {
  id: number;
  kind: TrackKind;
  /** Lanes: the edge. Movements: the edge the turn leads onto. */
  edge: number;
  /** Lanes: the lane index. Movements: the lane the turn leads into. */
  lane: number;
  /** Movements only: the movement id (−1 for lanes). */
  movement: number;
  /** Lanes: the node at the far end. Movements: the node they cross. */
  node: number;
  length: number;
  /** Lanes: ids of the movements that start from this lane. */
  movements: number[];
  /** Movements: the lane track they lead into (−1 for lanes). */
  nextLane: number;
  /** Coarse positions every `sampleStep` meters, for quick distance checks. */
  samples: Vec2[];
  sampleStep: number;
}

export interface TrackPose {
  pos: Vec2;
  heading: number;
  height: number;
  /** Nose-up angle on a sloping ramp (radians). */
  pitch: number;
  /** Front-wheel angle, positive to the left (radians). */
  steer: number;
}

/** Half the distance between a car's axles (m). */
const HALF_WHEELBASE = 1.35;
/** The front wheels point at the path this far ahead of them (m). */
const STEER_LOOK = 1;
/** Front wheels turn at most this far (radians). */
const MAX_STEER = 0.6;

export class TrackTable {
  readonly tracks: Track[] = [];
  private readonly laneBase: Int32Array;
  private readonly movementBase: number;
  readonly city: City;

  constructor(city: City) {
    this.city = city;
    const { edges, movements } = city.graph;
    this.laneBase = new Int32Array(edges.length);
    for (const e of edges) {
      this.laneBase[e.id] = this.tracks.length;
      for (let lane = 0; lane < e.lanes; lane++) {
        const path = at(e.laneCenterlines, lane);
        this.tracks.push({
          id: this.tracks.length,
          kind: 'lane',
          edge: e.id,
          lane,
          movement: -1,
          node: e.to,
          length: e.length,
          movements: e.movements.filter((mid) => at(movements, mid).fromLane === lane),
          nextLane: -1,
          samples: samplesOf(path, e.length, SAMPLE_STEP),
          sampleStep: SAMPLE_STEP,
        });
      }
    }
    this.movementBase = this.tracks.length;
    for (const m of movements) {
      this.tracks.push({
        id: this.tracks.length,
        kind: 'movement',
        edge: m.toEdge,
        lane: m.toLane,
        movement: m.id,
        node: m.node,
        length: m.length,
        movements: [],
        nextLane: this.laneTrack(m.toEdge, m.toLane),
        samples: samplesOf(m.path, m.length, TURN_SAMPLE_STEP),
        sampleStep: TURN_SAMPLE_STEP,
      });
    }
  }

  laneTrack(edge: number, lane: number): number {
    return (this.laneBase[edge] ?? 0) + lane;
  }

  movementTrack(movement: number): number {
    return this.movementBase + movement;
  }

  get(id: number): Track {
    // Hot path: called many times per car per step, so no bounds-checking helper.
    return this.tracks[id] as Track;
  }

  /** Rough position (within a meter or two), cheap enough to call for every car. */
  approxPos(id: number, u: number): Vec2 {
    const t = this.get(id);
    const clamped = Math.min(Math.max(u, 0), t.length);
    const i = Math.min(Math.floor(clamped / t.sampleStep), t.samples.length - 2);
    // The last interval is usually shorter than the others.
    const span = Math.min(t.sampleStep, t.length - i * t.sampleStep);
    const share = span > 0 ? (clamped - i * t.sampleStep) / span : 0;
    return lerp(at(t.samples, i), at(t.samples, i + 1), Math.min(1, share));
  }

  /**
   * Exact pose for drawing, the way a real car sits on its path: the rear and front
   * axles both follow the lane, and the body points from one to the other. Through
   * a turn the car then swings round like a real car instead of spinning on the spot,
   * and the heading stays steady across the short straight pieces a curve is made of.
   * The front wheels steer toward where the path goes next.
   */
  pose(id: number, u: number, exitLane: number): TrackPose {
    const centre = this.pointAt(id, u, exitLane);
    const rear = this.pointAt(id, u - HALF_WHEELBASE, exitLane).pos;
    const front = this.pointAt(id, u + HALF_WHEELBASE, exitLane).pos;
    const ahead = this.pointAt(id, u + HALF_WHEELBASE + STEER_LOOK, exitLane).pos;
    const heading = Math.atan2(front.y - rear.y, front.x - rear.x);
    const frontDir = Math.atan2(ahead.y - front.y, ahead.x - front.x);
    const rise =
      this.pointAt(id, u + 2, exitLane).height - this.pointAt(id, u - 2, exitLane).height;
    return {
      pos: centre.pos,
      heading,
      height: centre.height,
      pitch: Math.atan2(rise, 4),
      steer: Math.max(-MAX_STEER, Math.min(MAX_STEER, angleDiff(heading, frontDir))),
    };
  }

  /**
   * Position, direction and road height at u along a track. Beyond either end the
   * track carries straight on, which is where the next track (whose ends line up
   * with it, see turns.ts) continues.
   */
  private pointAt(
    id: number,
    u: number,
    exitLane: number,
  ): { pos: Vec2; dir: Vec2; height: number } {
    const t = this.get(id);
    if (u < 0 || u > t.length) {
      const end = this.pointAt(id, u < 0 ? 0 : t.length, exitLane);
      const over = u < 0 ? u : u - t.length;
      return { ...end, pos: { x: end.pos.x + end.dir.x * over, y: end.pos.y + end.dir.y * over } };
    }
    if (t.kind === 'movement') {
      const m = at(this.city.graph.movements, t.movement);
      const { pos, dir } = pointAlong(m.path, u);
      return { pos, dir, height: 0 };
    }
    const edge = at(this.city.graph.edges, t.edge);
    const height = edge.elevated ? bridgeHeight(u, edge.length, edge.peak) : 0;
    const a = laneAt(edge.laneCenterlines, t.lane, u, edge.length);
    if (exitLane === t.lane) return { pos: a.pos, dir: a.dir, height };
    // Changing lanes: ease across in the middle half of the edge, as the player does.
    const b = laneAt(edge.laneCenterlines, exitLane, u, edge.length);
    const x = Math.min(1, Math.max(0, (u / edge.length - 0.25) / 0.5));
    const eased = x * x * (3 - 2 * x);
    return { pos: lerp(a.pos, b.pos, eased), dir: a.dir, height };
  }
}

/** Point on lane `lane` at edge distance u (lanes on curves are a bit longer or shorter). */
function laneAt(lanes: Polyline[], lane: number, u: number, edgeLength: number) {
  const path = at(lanes, lane);
  return pointAlong(path, (u * polylineLengthCached(path)) / edgeLength);
}

const lengthCache = new WeakMap<Polyline, number>();
function polylineLengthCached(path: Polyline): number {
  let len = lengthCache.get(path);
  if (len === undefined) {
    len = polylineLength(path);
    lengthCache.set(path, len);
  }
  return len;
}

/** Positions every `step` meters of `nominal` length, plus the very end. */
function samplesOf(path: Polyline, nominal: number, step: number): Vec2[] {
  const scale = polylineLength(path) / Math.max(nominal, 1e-6);
  const out: Vec2[] = [];
  for (let u = 0; u < nominal; u += step) out.push(pointAlong(path, u * scale).pos);
  out.push(pointAlong(path, nominal * scale).pos);
  if (out.length < 2) out.push(out[0] as Vec2);
  return out;
}

const trackCache = new WeakMap<City, TrackTable>();

/** The track table for a city, built on first use. */
export function tracksFor(city: City): TrackTable {
  let table = trackCache.get(city);
  if (!table) {
    table = new TrackTable(city);
    trackCache.set(city, table);
  }
  return table;
}
