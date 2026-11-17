import type { City } from '../city/generateCity';
import type { Block } from '../city/districts';
import type { Park } from '../city/parkPaths';
import { at, dot, rightOf, type Rect, type Vec2 } from '../geometry';
import { hasCrosswalk, zebraCenter } from '../roads/crosswalks';
import { DRIVEWAY_WIDTH, halfWidth, SIDEWALK_WIDTH } from '../roads/profiles';
import { isSignalNode } from '../traffic/junctions';

/**
 * Where people can walk: the sidewalk round every block, and the zebra crossings that
 * join one block's sidewalk to the next.
 *
 * Blocks are axis-aligned rectangles, so each sidewalk is a "ring" round its block's
 * lot. A spot on a ring is (side, t, w):
 *   side 0..3 — bottom, right, top, left, going anticlockwise round the block;
 *   t        — meters along that side from its first corner;
 *   w        — meters out from the lot edge toward the curb (the curb is at
 *              SIDEWALK_WIDTH).
 * Walking anticlockwise keeps the street on your right; clockwise, the buildings.
 */

/** How busy each kind of block's sidewalk is: people per meter of sidewalk. */
const DENSITY: Record<Block['district'], number> = {
  downtown: 1 / 18,
  commercial: 1 / 28,
  residential: 1 / 55,
  suburban: 1 / 120,
};
const PARK_DENSITY = 1 / 45;
const LOT_DENSITY = 1 / 140;
const LANDMARK_DENSITY = 1 / 26;

/** People wait this far from the curb edge for a crossing (m, toward the buildings). */
export const CURB_WAIT = 0.35;

export interface Ring {
  block: number;
  lot: Rect;
  /** People per meter of sidewalk (before the time-of-day and weather factor). */
  density: number;
  /** Length of the sidewalk at its middle (m), for spawning. */
  perimeter: number;
  /** Stretch of one side crossed by a car park driveway (at road height), or null. */
  driveway: { side: number; t0: number; t1: number } | null;
  /** The crossings that start from this ring, sorted by side then t. */
  crossings: RingCrossing[];
  /** Ways into this block's park paths, sorted by side then t. */
  entrances: RingEntrance[];
}

export interface RingEntrance {
  /** Index into SidewalkNetwork.parks, and the path node at the sidewalk. */
  park: number;
  node: number;
  side: number;
  t: number;
}

export interface RingCrossing {
  crossing: number;
  /** Which end of the crossing this ring holds (0 or 1). */
  end: 0 | 1;
  side: number;
  t: number;
}

export interface CrossingEnd {
  ring: number;
  side: number;
  t: number;
  /** Where people wait on the curb (middle of the zebra's width). */
  curb: Vec2;
}

export interface Crossing {
  id: number;
  /** The incoming edge the zebra is painted on (it also spans that edge's twin). */
  edge: number;
  twin: number;
  node: number;
  /** A traffic light controls the junction: people wait for cars' red. */
  signal: boolean;
  center: Vec2;
  /** Unit vector from end 0 to end 1, across the street. */
  across: Vec2;
  /** Unit vector along the street, toward the junction. */
  along: Vec2;
  /** Curb to curb half-width of the street (m). */
  halfRoad: number;
  ends: [CrossingEnd, CrossingEnd];
  /** Turns whose cars drive over this zebra: out of `edge` and into `twin`. */
  movements: number[];
}

export interface SidewalkNetwork {
  rings: Ring[];
  crossings: Crossing[];
  /** Per movement: the crossings its cars drive over. */
  crossingsOfMovement: number[][];
  /** Ring index of each block. */
  ringOfBlock: number[];
  /** Footpaths through parks and plazas (the city's own list). */
  parks: readonly Park[];
}

/** The four sides of a lot: start corner, direction, length, and outward normal. */
export interface Side {
  start: Vec2;
  dir: Vec2;
  length: number;
  normal: Vec2;
}

export function sidesOf(lot: Rect): [Side, Side, Side, Side] {
  const w = lot.maxX - lot.minX;
  const h = lot.maxY - lot.minY;
  return [
    {
      start: { x: lot.minX, y: lot.minY },
      dir: { x: 1, y: 0 },
      length: w,
      normal: { x: 0, y: -1 },
    },
    { start: { x: lot.maxX, y: lot.minY }, dir: { x: 0, y: 1 }, length: h, normal: { x: 1, y: 0 } },
    {
      start: { x: lot.maxX, y: lot.maxY },
      dir: { x: -1, y: 0 },
      length: w,
      normal: { x: 0, y: 1 },
    },
    {
      start: { x: lot.minX, y: lot.maxY },
      dir: { x: 0, y: -1 },
      length: h,
      normal: { x: -1, y: 0 },
    },
  ];
}

/** A point on a sidewalk ring. */
export function ringPoint(side: Side, t: number, w: number): Vec2 {
  return {
    x: side.start.x + side.dir.x * t + side.normal.x * w,
    y: side.start.y + side.dir.y * t + side.normal.y * w,
  };
}

export function buildSidewalks(city: City): SidewalkNetwork {
  const { graph } = city;
  const ringOfBlock: number[] = [];
  const rings: Ring[] = city.blocks.map((block, i) => {
    ringOfBlock[block.id] = i;
    const lot = block.lot;
    const mid = SIDEWALK_WIDTH / 2;
    const perimeter = 2 * (lot.maxX - lot.minX + lot.maxY - lot.minY) + 2 * Math.PI * mid;
    return {
      block: block.id,
      lot,
      density: densityOf(block),
      perimeter,
      driveway: null,
      crossings: [],
      entrances: [],
    };
  });

  // Driveways: the side of the lot nearest the car park's entrance.
  for (const carPark of city.lots) {
    const ring = rings[ringOfBlock[carPark.blockId] ?? -1];
    if (!ring) continue;
    const sides = sidesOf(ring.lot);
    let best = 0;
    let bestGap = Infinity;
    sides.forEach((side, k) => {
      const gap = Math.abs(
        dot(
          { x: carPark.entrance.x - side.start.x, y: carPark.entrance.y - side.start.y },
          side.normal,
        ),
      );
      if (gap < bestGap) {
        bestGap = gap;
        best = k;
      }
    });
    const side = at(sides, best);
    const t = dot(
      { x: carPark.entrance.x - side.start.x, y: carPark.entrance.y - side.start.y },
      side.dir,
    );
    ring.driveway = { side: best, t0: t - DRIVEWAY_WIDTH / 2, t1: t + DRIVEWAY_WIDTH / 2 };
  }

  const crossings: Crossing[] = [];
  const crossingsOfMovement: number[][] = graph.movements.map(() => []);
  for (const edge of graph.edges) {
    if (!hasCrosswalk(graph, edge) || edge.twin === null) continue;
    const { pos: center, dir: along } = zebraCenter(edge);
    const right = rightOf(along);
    const halfRoad = halfWidth(edge.type);
    const out = halfRoad + SIDEWALK_WIDTH / 2;
    // End 0 is on the edge's right-hand sidewalk, end 1 across the street.
    const ends: CrossingEnd[] = [];
    for (const sign of [1, -1]) {
      const onWalk = { x: center.x + right.x * sign * out, y: center.y + right.y * sign * out };
      const found = findRing(rings, onWalk, { x: right.x * sign, y: right.y * sign });
      if (!found) break;
      const curbOut = halfRoad + CURB_WAIT;
      ends.push({
        ring: found.ring,
        side: found.side,
        t: found.t,
        curb: { x: center.x + right.x * sign * curbOut, y: center.y + right.y * sign * curbOut },
      });
    }
    if (ends.length !== 2) continue;
    const id = crossings.length;
    const movements = graph.movements
      .filter((m) => m.node === edge.to && (m.fromEdge === edge.id || m.toEdge === edge.twin))
      .map((m) => m.id);
    for (const m of movements) at(crossingsOfMovement, m).push(id);
    crossings.push({
      id,
      edge: edge.id,
      twin: edge.twin,
      node: edge.to,
      signal: isSignalNode(graph, edge.to),
      center,
      across: { x: -right.x, y: -right.y },
      along,
      halfRoad,
      ends: [at(ends, 0), at(ends, 1)],
      movements,
    });
    ends.forEach((end, k) => {
      at(rings, end.ring).crossings.push({
        crossing: id,
        end: k as 0 | 1,
        side: end.side,
        t: end.t,
      });
    });
  }
  for (const ring of rings) ring.crossings.sort((a, b) => a.side - b.side || a.t - b.t);

  // Park paths that reach the sidewalk.
  const parks = city.parks ?? [];
  parks.forEach((park, p) => {
    const ring = rings[ringOfBlock[park.blockId] ?? -1];
    if (!ring) return;
    park.nodes.forEach((node, n) => {
      if (node.entrance) ring.entrances.push({ park: p, node: n, ...node.entrance });
    });
    ring.entrances.sort((a, b) => a.side - b.side || a.t - b.t);
  });
  return { rings, crossings, crossingsOfMovement, ringOfBlock, parks };
}

function densityOf(block: Block): number {
  if (block.use === 'park') return PARK_DENSITY;
  if (block.use === 'parkingLot') return LOT_DENSITY;
  if (block.use === 'landmark') return LANDMARK_DENSITY;
  return DENSITY[block.district];
}

/**
 * The ring whose sidewalk holds point p, with p's side and t on it. The zebra lies near
 * the block's corner, so p may be in the corner square that two sides share: the side
 * facing the crossed street (its outward normal along `facing`) is the one wanted.
 */
function findRing(
  rings: Ring[],
  p: Vec2,
  facing: Vec2,
): { ring: number; side: number; t: number } | null {
  const m = SIDEWALK_WIDTH + 0.3;
  for (let i = 0; i < rings.length; i++) {
    const lot = at(rings, i).lot;
    if (p.x < lot.minX - m || p.x > lot.maxX + m || p.y < lot.minY - m || p.y > lot.maxY + m) {
      continue;
    }
    const sides = sidesOf(lot);
    for (let k = 0; k < 4; k++) {
      const side = at(sides, k);
      // The sidewalk faces the street when its outward normal points away from it.
      if (dot(side.normal, facing) > -0.9) continue;
      const rel = { x: p.x - side.start.x, y: p.y - side.start.y };
      const t = dot(rel, side.dir);
      const w = dot(rel, side.normal);
      if (t >= -m && t <= side.length + m && w > 0 && w <= m) {
        return { ring: i, side: k, t: Math.max(0.3, Math.min(side.length - 0.3, t)) };
      }
    }
  }
  return null;
}

const cache = new WeakMap<City, SidewalkNetwork>();

/** The city's sidewalk network, built once per city. */
export function sidewalksFor(city: City): SidewalkNetwork {
  let network = cache.get(city);
  if (!network) {
    network = buildSidewalks(city);
    cache.set(city, network);
  }
  return network;
}
