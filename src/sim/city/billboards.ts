import {
  add,
  distance,
  pointAlong,
  polylineLength,
  rectContains,
  rightOf,
  scale,
  sub,
  type Polyline,
  type Rect,
  type Vec2,
} from '../geometry';
import { halfWidth } from '../roads/profiles';
import type { RoadGraph } from '../roads/types';
import type { Rng } from '../rng';
import type { Block } from './districts';
import type { Building } from './buildings';
import { surfaceAt, type Terrain } from './scenery/terrain';

/**
 * Billboards: big lit adverts that make the city feel lived in. Two kinds:
 * - on the flat roofs of low and mid-rise buildings along the main streets, facing
 *   the street;
 * - on tall posts beside the highway, in a V so drivers in both directions see one.
 *
 * The sim only decides where they stand, which way they face and which advert they
 * show; src/render/billboards.ts draws them.
 */

export type BillboardMount = 'roof' | 'post';

export interface Billboard {
  mount: BillboardMount;
  /** Middle of the bottom edge of the board, on the map. */
  pos: Vec2;
  /** The way the board faces (radians, 0 = east). For a V, the middle of the V. */
  heading: number;
  /** Height of the bottom edge of the board (m). */
  base: number;
  /** What it stands on: the roof height, or 0 for posts on the ground (m). */
  ground: number;
  width: number;
  height: number;
  /** Which advert (an index into the renderer's list; wraps round). */
  ad: number;
}

/** Number of different adverts the renderer draws. */
export const AD_COUNT = 8;

/** No two billboards closer than this (m), so they stay special. */
const MIN_SPACING = 150;
/** Share of the suitable rooftops that get one. */
const ROOF_CHANCE = 0.45;
/** A rooftop board's side must be within this distance (m) of a main street's middle. */
const ROOF_STREET_REACH = 16;
const ROOF_LIFT = 1.4;
/** Highway boards: one about every this many meters of ring, where there's room. */
const POST_EVERY = 170;
/** They stand this far beyond the highway's edge, on the city side (m). */
const POST_SETBACK = 16;
const POST_BASE = 8;
/** Posts stay this far from the edge of every road (m). */
const POST_ROAD_GAP = 7;

export interface BillboardInputs {
  graph: RoadGraph;
  ring: Polyline;
  blocks: readonly Block[];
  buildings: readonly Building[];
  /** A waterfront city's land and water, so no post stands in the sea. */
  terrain?: Terrain | null;
}

export function placeBillboards(inputs: BillboardInputs, rng: Rng): Billboard[] {
  const placed: Billboard[] = [];
  const roomFor = (p: Vec2): boolean => placed.every((b) => distance(b.pos, p) >= MIN_SPACING);
  let ad = rng.int(0, AD_COUNT - 1);
  const nextAd = (): number => (ad = (ad + 1) % AD_COUNT);

  for (const roof of rooftopSpots(inputs)) {
    if (!rng.chance(ROOF_CHANCE) || !roomFor(roof.pos)) continue;
    placed.push({ ...roof, ad: nextAd() });
  }
  for (const post of postSpots(inputs)) {
    if (!roomFor(post.pos)) continue;
    placed.push({ ...post, ad: nextAd() });
  }
  return placed;
}

type Spot = Omit<Billboard, 'ad'>;

/**
 * The street-facing edge of every flat roof (no tower on top) that looks onto an
 * arterial. Downtown is skipped: its towers are too tall to see a roof board from
 * the street.
 */
function rooftopSpots({ graph, buildings }: BillboardInputs): Spot[] {
  const arterials = graph.edges.filter((e) => e.type === 'arterial' && !e.elevated);
  const spots: Spot[] = [];
  for (const b of buildings) {
    if (b.roof !== 'flat' || b.tower || b.district === 'downtown') continue;
    if (b.height < 7 || b.height > 32) continue;
    const best = streetSide(
      b.footprint,
      arterials.map((e) => e.centerline),
    );
    if (!best) continue;
    const width = Math.min(12, best.length * 0.8);
    if (width < 6) continue;
    spots.push({
      mount: 'roof',
      // Set back a little from the edge of the roof.
      pos: add(best.middle, scale(best.out, -1.2)),
      heading: Math.atan2(best.out.y, best.out.x),
      base: b.height + ROOF_LIFT,
      ground: b.height,
      width,
      height: width * 0.36,
    });
  }
  return spots;
}

/** The side of a footprint nearest a street, if one is close enough. */
function streetSide(
  r: Rect,
  streets: readonly Polyline[],
): { middle: Vec2; out: Vec2; length: number } | null {
  const sides = [
    {
      middle: { x: (r.minX + r.maxX) / 2, y: r.minY },
      out: { x: 0, y: -1 },
      length: r.maxX - r.minX,
    },
    {
      middle: { x: (r.minX + r.maxX) / 2, y: r.maxY },
      out: { x: 0, y: 1 },
      length: r.maxX - r.minX,
    },
    {
      middle: { x: r.minX, y: (r.minY + r.maxY) / 2 },
      out: { x: -1, y: 0 },
      length: r.maxY - r.minY,
    },
    {
      middle: { x: r.maxX, y: (r.minY + r.maxY) / 2 },
      out: { x: 1, y: 0 },
      length: r.maxY - r.minY,
    },
  ];
  let best: (typeof sides)[number] | null = null;
  let bestDistance = ROOF_STREET_REACH;
  for (const side of sides) {
    for (const line of streets) {
      const d = distanceToLine(side.middle, line);
      // The street must be in front of this side, not behind the building.
      const ahead = nearestOn(side.middle, line);
      const facing =
        (ahead.x - side.middle.x) * side.out.x + (ahead.y - side.middle.y) * side.out.y;
      if (d < bestDistance && facing > 0) {
        best = side;
        bestDistance = d;
      }
    }
  }
  return best;
}

/**
 * Spots along the highway on the city side, set back from the lanes, with nothing
 * else nearby: no road, no city block, no water.
 */
function postSpots({ graph, ring, blocks, terrain }: BillboardInputs): Spot[] {
  const total = polylineLength(ring);
  const spots: Spot[] = [];
  const width = 14;
  for (let s = POST_EVERY / 2; s < total; s += POST_EVERY) {
    const { pos, dir } = pointAlong(ring, s);
    // The ring runs counter-clockwise, so the city is on its left.
    const inward = scale(rightOf(dir), -1);
    const at = add(pos, scale(inward, halfWidth('highway') + POST_SETBACK));
    // The board's ends reach out sideways, so check them too.
    const ends = [add(at, scale(dir, width / 2)), add(at, scale(dir, -width / 2)), at];
    const clearOfRoads = graph.edges.every((e) =>
      ends.every((p) => distanceToLine(p, e.centerline) > halfWidth(e.type) + POST_ROAD_GAP),
    );
    if (!clearOfRoads) continue;
    if (blocks.some((b) => ends.some((p) => rectContains(b.bounds, p)))) continue;
    if (terrain && ends.some((p) => surfaceAt(terrain, p) !== 'land')) continue;
    spots.push({
      mount: 'post',
      pos: at,
      // Faces out toward the highway; the renderer splits it into a V.
      heading: Math.atan2(-inward.y, -inward.x),
      base: POST_BASE,
      ground: 0,
      width,
      height: 4.8,
    });
  }
  return spots;
}

/** The point on a polyline nearest p. */
function nearestOn(p: Vec2, line: Polyline): Vec2 {
  let best = line[0] as Vec2;
  let bestD = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as Vec2;
    const ab = sub(line[i] as Vec2, a);
    const len2 = ab.x * ab.x + ab.y * ab.y;
    const t =
      len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / len2)) : 0;
    const q = add(a, scale(ab, t));
    const d = distance(p, q);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

/** Shortest distance from p to a polyline. */
export function distanceToLine(p: Vec2, line: Polyline): number {
  return distance(p, nearestOn(p, line));
}
