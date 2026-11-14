import type { City } from '../city/generateCity';
import { at, distance, dot, sub, type Polyline, type Vec2 } from '../geometry';
import type { Movement, RoadEdge, RoadGraph, RoadType, TurnKind } from '../roads/types';

/**
 * Who may go when, at every node of the road graph. Worked out once per city.
 *
 * Two turns through the same intersection can clash in two ways:
 *   - they CROSS (a left turn across oncoming traffic, two crossing streets): only one
 *     car at a time may use the shared space, so cars take turns (reservations);
 *   - they MERGE into the same lane (a ramp joining the highway, a right turn into a
 *     street someone drives straight onto): both may move, but the one behind follows
 *     the one ahead, and the lower-priority car waits for a big enough gap.
 */

export type JunctionControl = 'signal' | 'yield' | 'free';

export interface JunctionTable {
  control: JunctionControl[];
  /** Per movement: the movements it crosses. */
  crosses: number[][];
  /** Per movement: other movements ending in the same lane. */
  merges: number[][];
  /** Per movement: right of way, higher goes first (see priorityOf). */
  priority: Int32Array;
}

/** Turn paths closer than this anywhere (m, centre to centre) would make cars touch. */
const CONFLICT_DISTANCE = 2.4;

/** Main roads go before side roads; ramps give way to everything. */
const ROAD_RANK: Record<RoadType, number> = { highway: 3, arterial: 2, local: 1, ramp: 0 };
/** Going straight goes before turning right, which goes before turning left. */
const TURN_RANK: Record<TurnKind, number> = { straight: 2, right: 1, left: 0 };

export function priorityOf(from: RoadEdge, turn: TurnKind): number {
  return ROAD_RANK[from.type] * 3 + TURN_RANK[turn];
}

/**
 * Which nodes get traffic lights: four-way crossings where at least one of the streets
 * is an arterial. Everything else with crossing traffic is a give-way junction.
 */
export function isSignalNode(graph: RoadGraph, nodeId: number): boolean {
  const node = at(graph.nodes, nodeId);
  if (node.kind !== 'intersection') return false;
  const streets = new Set<number>();
  let arterial = false;
  for (const id of [...node.inEdges, ...node.outEdges]) {
    const e = at(graph.edges, id);
    streets.add(e.twin === null ? e.id : Math.min(e.id, e.twin));
    if (e.type === 'arterial') arterial = true;
  }
  return arterial && streets.size === 4;
}

export function buildJunctions(city: City): JunctionTable {
  const { graph } = city;
  const crosses: number[][] = graph.movements.map(() => []);
  const merges: number[][] = graph.movements.map(() => []);
  const priority = new Int32Array(graph.movements.length);
  for (const m of graph.movements) priority[m.id] = priorityOf(at(graph.edges, m.fromEdge), m.turn);

  const byNode: Movement[][] = graph.nodes.map(() => []);
  for (const m of graph.movements) at(byNode, m.node).push(m);

  const control: JunctionControl[] = graph.nodes.map((n) => {
    const here = at(byNode, n.id);
    let conflicts = 0;
    for (let i = 0; i < here.length; i++) {
      for (let j = i + 1; j < here.length; j++) {
        const a = at(here, i);
        const b = at(here, j);
        const kind = conflictKind(a, b);
        if (kind === 'cross') {
          at(crosses, a.id).push(b.id);
          at(crosses, b.id).push(a.id);
        } else if (kind === 'merge') {
          at(merges, a.id).push(b.id);
          at(merges, b.id).push(a.id);
        }
        if (kind !== null) conflicts++;
      }
    }
    if (isSignalNode(graph, n.id)) return 'signal';
    return conflicts > 0 ? 'yield' : 'free';
  });
  return { control, crosses, merges, priority };
}

/** How two turns through the same node clash, if at all. */
export function conflictKind(a: Movement, b: Movement): 'cross' | 'merge' | null {
  // Same starting lane: one simply follows the other until they split.
  if (a.fromEdge === b.fromEdge && a.fromLane === b.fromLane) return null;
  if (a.toEdge === b.toEdge && a.toLane === b.toLane) return 'merge';
  // Quick reject: paths whose bounding boxes are far apart can't come close.
  if (boxGap(boxOf(a.path), boxOf(b.path)) >= CONFLICT_DISTANCE) return null;
  return polylineGap(a.path, b.path, CONFLICT_DISTANCE) < CONFLICT_DISTANCE ? 'cross' : null;
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const boxes = new WeakMap<Polyline, Box>();
function boxOf(path: Polyline): Box {
  let box = boxes.get(path);
  if (!box) {
    box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const p of path) {
      box.minX = Math.min(box.minX, p.x);
      box.minY = Math.min(box.minY, p.y);
      box.maxX = Math.max(box.maxX, p.x);
      box.maxY = Math.max(box.maxY, p.y);
    }
    boxes.set(path, box);
  }
  return box;
}

const boxGap = (a: Box, b: Box): number =>
  Math.hypot(
    Math.max(0, a.minX - b.maxX, b.minX - a.maxX),
    Math.max(0, a.minY - b.maxY, b.minY - a.maxY),
  );

/**
 * Smallest distance between two polylines. Stops early once it is below `enough`,
 * since callers only need to know whether the paths come that close.
 */
export function polylineGap(a: Polyline, b: Polyline, enough = 0): number {
  let best = Infinity;
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      best = Math.min(best, segmentGap(at(a, i - 1), at(a, i), at(b, j - 1), at(b, j)));
      if (best < enough) return best;
    }
  }
  return best;
}

function segmentGap(p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2): number {
  if (segmentsCross(p1, p2, q1, q2)) return 0;
  return Math.min(
    pointSegment(p1, q1, q2),
    pointSegment(p2, q1, q2),
    pointSegment(q1, p1, p2),
    pointSegment(q2, p1, p2),
  );
}

function pointSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, dot(sub(p, a), ab) / len2));
  return distance(p, { x: a.x + ab.x * t, y: a.y + ab.y * t });
}

function segmentsCross(p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2): boolean {
  const d1 = orient(q1, q2, p1);
  const d2 = orient(q1, q2, p2);
  const d3 = orient(p1, p2, q1);
  const d4 = orient(p1, p2, q2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

const orient = (a: Vec2, b: Vec2, c: Vec2): number =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

const junctionCache = new WeakMap<City, JunctionTable>();

export function junctionsFor(city: City): JunctionTable {
  let table = junctionCache.get(city);
  if (!table) {
    table = buildJunctions(city);
    junctionCache.set(city, table);
  }
  return table;
}
