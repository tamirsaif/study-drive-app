import type { Block } from '../city/districts';
import {
  add,
  at,
  dot,
  headingOf,
  pointAlong,
  rectContains,
  rightOf,
  scale,
  sub,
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
/** Lot bays: a little roomier than the legal minimum, so cars turn in calmly. */
export const LOT_SPOT_WIDTH = 2.75;
export const LOT_SPOT_DEPTH = 5.5;
/** Width of a driving aisle between two rows of spots. */
export const LOT_AISLE = 6.5;
const LOT_MARGIN = 2;
/** The turn off the street into a lot's driveway starts this far before it (m). */
export const LOT_TURN_IN = 7;
/** Curb spots stay this far from a lot driveway, so the way in is never blocked (m). */
const DRIVEWAY_CLEARANCE = 14;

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

  const accesses = blocks.map((b) => (b.use === 'parkingLot' ? lotAccess(graph, b) : null));
  const nearDriveway = (edge: RoadEdge, offset: number): boolean =>
    accesses.some(
      (a) =>
        a !== null && a.edge.id === edge.id && Math.abs(a.offset - offset) < DRIVEWAY_CLEARANCE,
    );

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
      if (!nearDriveway(edge, offset)) spots.push(curbSpot(spots.length, edge, offset));
    }
  }

  blocks.forEach((block, i) => {
    const access = accesses[i];
    if (!access) return;
    const layout = lotLayout(block, access.edge, access.offset);
    const lot: ParkingLot = {
      id: lots.length,
      blockId: block.id,
      edgeId: access.edge.id,
      offset: access.offset - LOT_TURN_IN,
      entrance: access.entrance,
      spots: [],
      aisles: layout.aisles,
    };
    for (const { pos, heading, approach } of layout.spots) {
      const id = spots.length;
      spots.push({
        id,
        kind: 'lot',
        edgeId: lot.edgeId,
        offset: lot.offset,
        pos,
        heading,
        lotId: lot.id,
        approach,
      });
      lot.spots.push(id);
    }
    lots.push(lot);
  });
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
    approach: null,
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

interface LotLayout {
  spots: Array<{ pos: Vec2; heading: number; approach: Vec2[] }>;
  aisles: Array<[Vec2, Vec2]>;
}

/**
 * A lot laid out the way real ones are, measured from where its driveway leaves the
 * street: a front aisle running along the street side, and from it, aisles going
 * deeper into the lot with a row of nose-in spots on each side.
 *
 * Positions are worked out in the lot's own frame: `a` runs along the street (the
 * direction of travel), `b` goes from the street lane into the lot.
 */
function lotLayout(block: Block, edge: RoadEdge, offset: number): LotLayout {
  const lane = pointAlong(at(edge.laneCenterlines, 0), offset);
  const along = lane.dir;
  const into = rightOf(along);
  const world = (a: number, b: number): Vec2 => add(lane.pos, add(scale(along, a), scale(into, b)));

  // The lot's extent in that frame.
  const r = block.lot;
  const corners = [
    { x: r.minX, y: r.minY },
    { x: r.maxX, y: r.minY },
    { x: r.minX, y: r.maxY },
    { x: r.maxX, y: r.maxY },
  ].map((c) => sub(c, lane.pos));
  const as = corners.map((c) => dot(c, along));
  const bs = corners.map((c) => dot(c, into));
  const aMin = Math.min(...as) + LOT_MARGIN;
  const aMax = Math.max(...as) - LOT_MARGIN;
  const bNear = Math.min(...bs) + LOT_MARGIN;
  const bFar = Math.max(...bs) - LOT_MARGIN;

  const front = bNear + LOT_AISLE / 2;
  const rowStart = bNear + LOT_AISLE;
  const perRow = Math.floor((bFar - rowStart) / LOT_SPOT_WIDTH);
  const module = 2 * LOT_SPOT_DEPTH + LOT_AISLE;
  const modules = Math.floor((aMax - aMin) / module);
  const spareA = aMax - aMin - modules * module;
  const out: LotLayout = { spots: [], aisles: [] };
  if (perRow < 1 || modules < 1) return out;

  out.aisles.push([world(aMin, front), world(aMax, front)]);
  for (let m = 0; m < modules; m++) {
    const aisle = aMin + spareA / 2 + module * (m + 0.5);
    out.aisles.push([world(aisle, rowStart), world(aisle, rowStart + perRow * LOT_SPOT_WIDTH)]);
    for (const side of [-1, 1]) {
      const a = aisle + side * (LOT_AISLE / 2 + LOT_SPOT_DEPTH / 2);
      for (let k = 0; k < perRow; k++) {
        const b = rowStart + LOT_SPOT_WIDTH * (k + 0.5);
        out.spots.push({
          pos: world(a, b),
          heading: headingOf(scale(along, side)),
          // Lane → driveway → front aisle → this row's aisle → into the spot.
          approach: [
            world(-LOT_TURN_IN, 0),
            world(0, 0),
            world(0, front),
            world(aisle, front),
            world(aisle, b),
            world(a, b),
          ],
        });
      }
    }
  }
  return out;
}
