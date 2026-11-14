import {
  add,
  angleDiff,
  at,
  distance,
  endDirection,
  headingOf,
  polylineLength,
  sampleCubicBezier,
  scale,
  startDirection,
  sub,
  type Vec2,
} from '../geometry';
import type { Movement, RoadEdge, RoadGraph, TurnKind } from './types';

/** Movements sharper than this (degrees) count as turns; gentler ones as straight on. */
const STRAIGHT_LIMIT = (30 * Math.PI) / 180;
/** Anything sharper than this would be a U-turn, which we never allow. */
const U_TURN_LIMIT = (150 * Math.PI) / 180;
/**
 * Bezier handle length as a share of the gap between the two lane ends. Around 0.4
 * makes a 90° turn close to a circular arc, which steers smoothly.
 */
const HANDLE_SHARE = 0.4;
const CURVE_SEGMENTS = 12;

/** Left, right or straight from the change in heading; null for a U-turn. */
export function classifyTurn(dirIn: Vec2, dirOut: Vec2): TurnKind | null {
  const a = angleDiff(headingOf(dirIn), headingOf(dirOut));
  if (Math.abs(a) > U_TURN_LIMIT) return null;
  if (Math.abs(a) < STRAIGHT_LIMIT) return 'straight';
  return a > 0 ? 'left' : 'right';
}

/**
 * Which lane connects to which. Straight keeps its lane; right turns go curb lane to
 * curb lane; left turns go inner lane to inner lane (like real lane discipline).
 */
export function lanePairs(
  turn: TurnKind,
  lanesIn: number,
  lanesOut: number,
): Array<[number, number]> {
  if (turn === 'right') return [[0, 0]];
  if (turn === 'left') return [[lanesIn - 1, lanesOut - 1]];
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < Math.min(lanesIn, lanesOut); i++) pairs.push([i, i]);
  return pairs;
}

/**
 * A smooth curve from the end of one lane to the start of another. The handles point
 * along each lane, so the car's heading never jumps where the curve meets the road.
 */
export function makeMovement(
  graph: RoadGraph,
  nodeId: number,
  from: RoadEdge,
  fromLane: number,
  to: RoadEdge,
  toLane: number,
  turn: TurnKind,
): Movement {
  const laneIn = at(from.laneCenterlines, fromLane);
  const laneOut = at(to.laneCenterlines, toLane);
  const a = at(laneIn, laneIn.length - 1);
  const b = at(laneOut, 0);
  const handle = distance(a, b) * HANDLE_SHARE;
  const curve: [Vec2, Vec2, Vec2, Vec2] = [
    a,
    add(a, scale(endDirection(laneIn), handle)),
    sub(b, scale(startDirection(laneOut), handle)),
    b,
  ];
  const path = sampleCubicBezier(curve, CURVE_SEGMENTS);
  const movement: Movement = {
    id: graph.movements.length,
    node: nodeId,
    fromEdge: from.id,
    fromLane,
    toEdge: to.id,
    toLane,
    turn,
    curve,
    path,
    length: polylineLength(path),
  };
  graph.movements.push(movement);
  from.movements.push(movement.id);
  return movement;
}

/**
 * Every allowed movement through an ordinary node: each incoming edge to each outgoing
 * edge except its own twin (no U-turns). At a ramp junction cars may not go straight
 * from an exit ramp back onto an entry ramp.
 */
export function addNodeMovements(graph: RoadGraph, nodeId: number): void {
  const node = at(graph.nodes, nodeId);
  for (const inId of node.inEdges) {
    const from = at(graph.edges, inId);
    for (const outId of node.outEdges) {
      const to = at(graph.edges, outId);
      if (from.twin === to.id) continue;
      if (node.kind === 'rampJunction' && from.type === 'ramp' && to.type === 'ramp') continue;
      const turn = classifyTurn(
        endDirection(at(from.laneCenterlines, 0)),
        startDirection(at(to.laneCenterlines, 0)),
      );
      if (!turn) continue;
      for (const [li, lo] of lanePairs(turn, from.lanes, to.lanes)) {
        makeMovement(graph, nodeId, from, li, to, lo, turn);
      }
    }
  }
}
