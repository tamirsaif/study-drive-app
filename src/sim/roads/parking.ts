import type { Block } from '../city/districts';
import {
  add,
  at,
  headingOf,
  pointAlong,
  rectContains,
  rightOf,
  scale,
  type Polyline,
  type Vec2,
} from '../geometry';
import type { Rng } from '../rng';
import { CURB_SPOT_OFFSET, halfWidth } from './profiles';
import type { ParkingLot, ParkingSpot, RoadEdge, RoadGraph } from './types';

/** Curb spot length along the street. */
export const CURB_SPOT_LENGTH = 6.5;
/** Curb spots stay this far from the ends of an edge, clear of intersections. */
export const CURB_CLEARANCE = 15;
const LOT_SPOT_WIDTH = 2.6;
const LOT_SPOT_DEPTH = 5;
const LOT_AISLE = 6;
const LOT_MARGIN = 3;

export interface Parking {
  spots: ParkingSpot[];
  lots: ParkingLot[];
}

/**
 * Places parking: runs of 2–4 curb spots on some local streets, plus a grid of spots
 * in each parking-lot block. Every spot records the edge and distance where the car
 * leaves the road, so the route planner can aim for "this edge, this many meters".
 */
export function buildParking(
  graph: RoadGraph,
  blocks: Block[],
  curbChance: number,
  rng: Rng,
): Parking {
  const spots: ParkingSpot[] = [];
  const lots: ParkingLot[] = [];

  const curbRng = rng.fork('curb');
  for (const edge of graph.edges) {
    if (edge.type !== 'local' || edge.twin === null) continue;
    const room = edge.length - 2 * CURB_CLEARANCE;
    const fits = Math.floor(room / CURB_SPOT_LENGTH);
    // Draw both numbers for every edge so one edge's result never shifts the next.
    const wanted = curbRng.int(2, 4);
    const roll = curbRng.float();
    const startShare = curbRng.float();
    if (fits < 2 || roll >= curbChance) continue;
    const count = Math.min(wanted, fits);
    const start = CURB_CLEARANCE + startShare * (room - count * CURB_SPOT_LENGTH);
    for (let k = 0; k < count; k++) {
      const offset = start + CURB_SPOT_LENGTH * (k + 0.5);
      spots.push(curbSpot(spots.length, edge, offset));
    }
  }

  for (const block of blocks) {
    if (block.use !== 'parkingLot') continue;
    const access = lotAccess(graph, block);
    if (!access) continue;
    const lot: ParkingLot = {
      id: lots.length,
      blockId: block.id,
      edgeId: access.edge.id,
      offset: access.offset,
      entrance: access.entrance,
      spots: [],
    };
    for (const { pos, heading } of lotSpotPositions(block)) {
      const id = spots.length;
      spots.push({
        id,
        kind: 'lot',
        edgeId: lot.edgeId,
        offset: lot.offset,
        pos,
        heading,
        lotId: lot.id,
      });
      lot.spots.push(id);
    }
    lots.push(lot);
  }
  return { spots, lots };
}

function curbSpot(id: number, edge: RoadEdge, offset: number): ParkingSpot {
  const lane = at(edge.laneCenterlines, 0);
  const { pos, dir } = pointAlong(lane, offset);
  const shift = CURB_SPOT_OFFSET - at(edge.laneOffsets, 0);
  return {
    id,
    kind: 'curb',
    edgeId: edge.id,
    offset,
    pos: add(pos, scale(rightOf(dir), shift)),
    heading: headingOf(dir),
    lotId: null,
  };
}

/**
 * The street the lot's driveway opens onto: the longest city edge that runs along the
 * block with the block on its right (so the car turns in without crossing traffic).
 */
function lotAccess(
  graph: RoadGraph,
  block: Block,
): { edge: RoadEdge; offset: number; entrance: Vec2 } | null {
  let best: { edge: RoadEdge; offset: number; entrance: Vec2 } | null = null;
  for (const edge of graph.edges) {
    if (edge.type !== 'local' && edge.type !== 'arterial') continue;
    const mid = pointAlong(edge.centerline as Polyline, edge.length / 2);
    const entrance = add(mid.pos, scale(rightOf(mid.dir), halfWidth(edge.type) + 3));
    if (
      !rectContains(block.bounds, entrance) ||
      !rectContains(block.lot, add(entrance, scale(rightOf(mid.dir), 3)))
    )
      continue;
    if (!best || edge.length > best.edge.length) best = { edge, offset: edge.length / 2, entrance };
  }
  return best;
}

/** Pairs of nose-in rows facing a shared aisle, centred in the lot. */
function lotSpotPositions(block: Block): Array<{ pos: Vec2; heading: number }> {
  const r = block.lot;
  const out: Array<{ pos: Vec2; heading: number }> = [];
  const width = r.maxX - r.minX - 2 * LOT_MARGIN;
  const height = r.maxY - r.minY - 2 * LOT_MARGIN;
  const perRow = Math.floor(width / LOT_SPOT_WIDTH);
  const rowStartX = r.minX + LOT_MARGIN + (width - perRow * LOT_SPOT_WIDTH) / 2;
  // Each pair is row + aisle + row; pairs are separated by another aisle.
  const pairHeight = 2 * LOT_SPOT_DEPTH + LOT_AISLE;
  const pairs = Math.floor((height + LOT_AISLE) / (pairHeight + LOT_AISLE));
  const used = pairs * pairHeight + Math.max(0, pairs - 1) * LOT_AISLE;
  for (let p = 0; p < pairs; p++) {
    const y = r.minY + LOT_MARGIN + (height - used) / 2 + p * (pairHeight + LOT_AISLE);
    for (const [cy, heading] of [
      [y + LOT_SPOT_DEPTH / 2, -Math.PI / 2],
      [y + LOT_SPOT_DEPTH + LOT_AISLE + LOT_SPOT_DEPTH / 2, Math.PI / 2],
    ] as const) {
      for (let k = 0; k < perRow; k++) {
        out.push({ pos: { x: rowStartX + LOT_SPOT_WIDTH * (k + 0.5), y: cy }, heading });
      }
    }
  }
  return out;
}
