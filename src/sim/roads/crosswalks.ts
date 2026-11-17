import { at, endDirection, type Polyline, type Vec2 } from '../geometry';
import type { RoadEdge, RoadGraph } from './types';

/**
 * Zebra crossings: where they are painted, shared by the drawing code (cityMesh) and
 * the pedestrians (who walk across them).
 *
 * Every two-way street gets one where it runs into an intersection. It lies just past
 * the end of the lanes, in the corner space before the cross street: cars waiting at
 * the stop line (the end of their lane) stand behind it, like at a real junction. The
 * crossing spans the whole street, both directions, from curb to curb.
 */

/** Gap between the end of the lanes (the stop line) and the zebra (m). */
export const ZEBRA_START = 0.5;
/** How wide the zebra is, measured along the street (m). */
export const ZEBRA_LENGTH = 3;

/** True when a zebra is painted at the end of this edge (just before its `to` node). */
export function hasCrosswalk(graph: RoadGraph, edge: RoadEdge): boolean {
  return edge.twin !== null && graph.nodes[edge.to]?.kind === 'intersection';
}

/**
 * The zebra's middle line along the street, in the edge's direction of travel: from
 * `from` to `to` meters past the end of its centerline (0 = near side, 1 = far side).
 */
export function zebraStrip(edge: RoadEdge, from = 0, to = 1): Polyline {
  const end = at(edge.centerline, edge.centerline.length - 1);
  const dir = endDirection(edge.centerline);
  const point = (k: number): Vec2 => {
    const d = ZEBRA_START + ZEBRA_LENGTH * k;
    return { x: end.x + dir.x * d, y: end.y + dir.y * d };
  };
  return [point(from), point(to)];
}

/** The middle of the zebra and the street's direction there (toward the junction). */
export function zebraCenter(edge: RoadEdge): { pos: Vec2; dir: Vec2 } {
  const [a, b] = zebraStrip(edge, 0.5, 1);
  const dir = endDirection(edge.centerline);
  return { pos: a ?? (b as Vec2), dir };
}
