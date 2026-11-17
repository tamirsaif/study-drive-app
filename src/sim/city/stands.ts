import type { Rect, Vec2 } from '../geometry';
import type { Rng } from '../rng';
import type { Building } from './buildings';
import type { Block } from './districts';
import { onLandmark, type Landmark } from './landmarks';
import { distanceToPaths, type Park } from './parkPaths';
import type { Tree } from './props';

/**
 * Street life in front of the buildings: food carts, kiosks and market stalls, café
 * tables, bike racks and litter bins. Most are downtown and on the shopping streets,
 * a few in the parks and squares, and the odd café or bike rack on residential streets.
 *
 * Everything stands on the strip of the lot between the sidewalk and the buildings
 * (buildings are always set back at least 1.5 m), facing the street. That keeps the
 * sidewalk itself free, so the people walking there never have to step round them.
 *
 * The sim only decides what goes where; src/render/stands.ts draws them.
 */

export type StandKind =
  | 'hotdog'
  | 'coffee'
  | 'icecream'
  | 'pretzel'
  | 'news'
  | 'flowers'
  | 'fruit'
  | 'cafe'
  | 'bikes'
  | 'bin';

export interface Stand {
  kind: StandKind;
  /** Middle of the footprint on the map. */
  pos: Vec2;
  /** The way the front faces: toward the street (radians, 0 = east). */
  heading: number;
  /** The footprint the stand fills on the ground, map axes. */
  footprint: Rect;
  blockId: number;
}

/** Footprint of each kind: length along the street, depth back from it (m). */
export const STAND_SIZE: Record<StandKind, { along: number; depth: number }> = {
  hotdog: { along: 2.2, depth: 1.5 },
  coffee: { along: 2.2, depth: 1.5 },
  icecream: { along: 2.0, depth: 1.4 },
  pretzel: { along: 2.0, depth: 1.4 },
  news: { along: 2.6, depth: 1.9 },
  flowers: { along: 3.2, depth: 1.8 },
  fruit: { along: 3.2, depth: 1.8 },
  cafe: { along: 4.6, depth: 2.4 },
  bikes: { along: 3.0, depth: 1.9 },
  bin: { along: 0.5, depth: 0.5 },
};

/** Gap kept between the lot edge (the back of the sidewalk) and a stand (m). */
const EDGE_GAP = 0.25;
/** Room kept clear in front of a building's wall (m). */
const WALL_GAP = 0.6;
/** Room kept round every stand, tree and landmark (m). */
const CLEARANCE = 1.2;
/** Nothing within this distance of a block's corner, where the zebras are (m). */
const CORNER_CLEARANCE = 7;

interface Mix {
  /** Average spacing between stands along a side (m), or 0 for none. */
  spacing: number;
  kinds: Array<[StandKind, number]>;
  /** Chance of a litter bin between stands. */
  bins: number;
}

/** What each kind of place gets, and how much of it. */
const MIX: Record<string, Mix> = {
  downtown: {
    spacing: 26,
    kinds: [
      ['hotdog', 3],
      ['coffee', 3],
      ['pretzel', 2],
      ['news', 3],
      ['flowers', 2],
      ['fruit', 1],
      ['cafe', 3],
      ['bikes', 2],
    ],
    bins: 0.6,
  },
  commercial: {
    spacing: 30,
    kinds: [
      ['hotdog', 2],
      ['coffee', 2],
      ['icecream', 1],
      ['news', 2],
      ['flowers', 2],
      ['fruit', 3],
      ['cafe', 4],
      ['bikes', 2],
    ],
    bins: 0.5,
  },
  residential: {
    spacing: 70,
    kinds: [
      ['cafe', 2],
      ['bikes', 3],
      ['flowers', 1],
    ],
    bins: 0.25,
  },
  suburban: { spacing: 0, kinds: [], bins: 0 },
  // Parks and squares: carts by the paths in, a bench-side ice cream.
  park: {
    spacing: 45,
    kinds: [
      ['icecream', 3],
      ['hotdog', 2],
      ['coffee', 2],
      ['pretzel', 1],
    ],
    bins: 0.4,
  },
};

export interface StandInput {
  blocks: readonly Block[];
  buildings: readonly Building[];
  landmarks: readonly Landmark[];
  /** Park paths, lamps and benches: stands keep off them. Optional for old callers. */
  parks?: readonly Park[];
  trees: readonly Tree[];
}

export function placeStands(input: StandInput, rng: Rng): Stand[] {
  const stands: Stand[] = [];
  const byBlock = new Map<number, Building[]>();
  for (const b of input.buildings) {
    const list = byBlock.get(b.blockId) ?? [];
    list.push(b);
    byBlock.set(b.blockId, list);
  }
  for (const block of input.blocks) {
    const mix = mixFor(block, input.landmarks);
    if (!mix || mix.spacing <= 0) continue;
    // Each block gets its own stream, so one block's choices never move another's.
    const blockRng = rng.fork(`block-${block.id}`);
    const landmarks = input.landmarks.filter((l) => l.blockId === block.id);
    const walls = (byBlock.get(block.id) ?? []).map((b) => grow(b.footprint, WALL_GAP));
    const trees = input.trees.filter((t) => near(block.lot, t.pos, 4));
    const park = input.parks?.find((p) => p.blockId === block.id);
    const onPath = (r: Rect): boolean => {
      if (!park) return false;
      const c = { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 };
      const reach = Math.hypot(r.maxX - r.minX, r.maxY - r.minY) / 2;
      return (
        distanceToPaths(park, c) < park.width / 2 + reach + 0.4 ||
        [...park.lamps, ...park.benches].some((f) => overlapsCircle(r, f.pos, 1))
      );
    };
    const blocked = (r: Rect): boolean =>
      !inside(block.lot, r) ||
      onPath(r) ||
      walls.some((w) => overlaps(w, r)) ||
      trees.some((t) => overlapsCircle(r, t.pos, 0.6)) ||
      landmarks.some((l) => cornersOf(r).some((p) => onLandmark(l, p, CLEARANCE + 2))) ||
      stands.some((s) => overlaps(grow(s.footprint, CLEARANCE), r));

    for (const side of sidesOf(block.lot)) {
      const length = side.length;
      let s = CORNER_CLEARANCE + blockRng.range(0, mix.spacing);
      while (s < length - CORNER_CLEARANCE) {
        const kind = pickWeighted(mix.kinds, blockRng);
        const size = STAND_SIZE[kind];
        const center = s + size.along / 2;
        if (center + size.along / 2 > length - CORNER_CLEARANCE) break;
        const stand = standAt(kind, side, center, block.id);
        if (!blocked(stand.footprint)) {
          stands.push(stand);
          // A litter bin just past it, for the wrappers.
          if (blockRng.chance(mix.bins)) {
            const bin = standAt('bin', side, center + size.along / 2 + 1.7, block.id);
            if (!blocked(bin.footprint)) stands.push(bin);
          }
        }
        s += size.along + mix.spacing * blockRng.range(0.6, 1.4);
      }
    }
  }
  return stands;
}

/** The mix for a block, or null if it gets nothing (car parks, the stadium...). */
function mixFor(block: Block, landmarks: readonly Landmark[]): Mix | null {
  if (block.use === 'buildings') return MIX[block.district] ?? null;
  if (block.use === 'park') return MIX.park ?? null;
  const landmark = landmarks.find((l) => l.blockId === block.id);
  if (landmark && (landmark.kind === 'plaza' || landmark.kind === 'pond')) return MIX.park ?? null;
  return null;
}

interface LotSide {
  /** Corner the side starts at, its direction, and the way into the lot. */
  start: Vec2;
  dir: Vec2;
  inward: Vec2;
  length: number;
}

/** The four sides of a lot, each running along its edge with the lot on the left. */
function sidesOf(r: Rect): LotSide[] {
  const w = r.maxX - r.minX;
  const h = r.maxY - r.minY;
  return [
    { start: { x: r.minX, y: r.minY }, dir: { x: 1, y: 0 }, inward: { x: 0, y: 1 }, length: w },
    { start: { x: r.maxX, y: r.minY }, dir: { x: 0, y: 1 }, inward: { x: -1, y: 0 }, length: h },
    { start: { x: r.maxX, y: r.maxY }, dir: { x: -1, y: 0 }, inward: { x: 0, y: -1 }, length: w },
    { start: { x: r.minX, y: r.maxY }, dir: { x: 0, y: -1 }, inward: { x: 1, y: 0 }, length: h },
  ];
}

/** A stand of this kind `t` meters along a side, its back to the buildings. */
function standAt(kind: StandKind, side: LotSide, t: number, blockId: number): Stand {
  const size = STAND_SIZE[kind];
  const back = EDGE_GAP + size.depth / 2;
  const pos = {
    x: side.start.x + side.dir.x * t + side.inward.x * back,
    y: side.start.y + side.dir.y * t + side.inward.y * back,
  };
  // Footprint in map axes: the "along" size lies along the side's direction.
  const hx = Math.abs(side.dir.x) * size.along + Math.abs(side.inward.x) * size.depth;
  const hy = Math.abs(side.dir.y) * size.along + Math.abs(side.inward.y) * size.depth;
  return {
    kind,
    pos,
    heading: Math.atan2(-side.inward.y, -side.inward.x),
    footprint: {
      minX: pos.x - hx / 2,
      maxX: pos.x + hx / 2,
      minY: pos.y - hy / 2,
      maxY: pos.y + hy / 2,
    },
    blockId,
  };
}

function pickWeighted(kinds: Array<[StandKind, number]>, rng: Rng): StandKind {
  const total = kinds.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng.float() * total;
  for (const [kind, w] of kinds) {
    roll -= w;
    if (roll < 0) return kind;
  }
  return kinds[kinds.length - 1]?.[0] ?? 'bin';
}

const grow = (r: Rect, by: number): Rect => ({
  minX: r.minX - by,
  minY: r.minY - by,
  maxX: r.maxX + by,
  maxY: r.maxY + by,
});

const overlaps = (a: Rect, b: Rect): boolean =>
  a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

const inside = (outer: Rect, r: Rect): boolean =>
  r.minX >= outer.minX && r.maxX <= outer.maxX && r.minY >= outer.minY && r.maxY <= outer.maxY;

const near = (r: Rect, p: Vec2, by: number): boolean =>
  p.x > r.minX - by && p.x < r.maxX + by && p.y > r.minY - by && p.y < r.maxY + by;

function overlapsCircle(r: Rect, c: Vec2, radius: number): boolean {
  const dx = Math.max(r.minX - c.x, 0, c.x - r.maxX);
  const dy = Math.max(r.minY - c.y, 0, c.y - r.maxY);
  return dx * dx + dy * dy < (radius + CLEARANCE) ** 2;
}

const cornersOf = (r: Rect): Vec2[] => [
  { x: r.minX, y: r.minY },
  { x: r.maxX, y: r.minY },
  { x: r.maxX, y: r.maxY },
  { x: r.minX, y: r.maxY },
  { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 },
];
