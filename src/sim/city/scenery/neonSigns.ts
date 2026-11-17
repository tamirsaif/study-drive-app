import type { Rect, Vec2 } from '../../geometry';
import type { Rng } from '../../rng';
import type { Building } from '../buildings';
import type { Block, District } from '../districts';

/**
 * Neon shop signs. Shops and downtown buildings that face a street get a sign over
 * the shop window, some get a tall "blade" sign sticking out from the wall, and a few
 * downtown towers get a big sign on the roof. The sim picks where and what; the
 * renderer draws the glowing letters.
 */

export const NEON_LABELS = [
  'CAFE', 'BAR', 'HOTEL', 'RAMEN', 'BOOKS', '24H', 'PIZZA', 'DINER',
  'JAZZ', 'ARCADE', 'TEA', 'SUSHI', 'CINEMA', 'FLOWERS', 'BAKERY', 'LAUNDRY',
] as const; // prettier-ignore

/** How many sign colours the renderer has. */
export const NEON_COLOR_COUNT = 5;

export type NeonKind = 'board' | 'blade' | 'roof';

export interface NeonSign {
  kind: NeonKind;
  /** The middle of the sign's bottom edge, on the map. */
  pos: Vec2;
  /** Height of the bottom edge above the sidewalk (m). */
  base: number;
  /** The way the sign faces, radians. */
  facing: number;
  /** Which word (index into NEON_LABELS) and which colour. */
  label: number;
  color: number;
  width: number;
  height: number;
  /** 0–1: where this sign is in its slow breathing, so they don't pulse together. */
  phase: number;
}

/** Share of street-facing walls that get a sign, by district. */
const SIGN_CHANCE: Record<District, number> = {
  downtown: 0.45,
  commercial: 0.6,
  residential: 0.07,
  suburban: 0,
};
/** A wall counts as facing the street if it is this close to the sidewalk (m). */
const STREET_DEPTH = 8;
const BOARD_BASE = 3.5;
const BLADE_BASE = 4.5;
const ROOF_SIGN_MIN_HEIGHT = 45;
const ROOF_SIGN_CHANCE = 0.18;

interface Wall {
  /** Middle of the wall, its length, and the direction it faces. */
  mid: Vec2;
  length: number;
  facing: number;
  /** Unit vector along the wall. */
  along: Vec2;
  out: Vec2;
}

export function buildNeonSigns(
  blocks: readonly Block[],
  buildings: readonly Building[],
  rng: Rng,
): NeonSign[] {
  const signs: NeonSign[] = [];
  const lots = new Map(blocks.map((b) => [b.id, b.lot]));
  for (const b of buildings) {
    const lot = lots.get(b.blockId);
    if (!lot) continue;
    const top = b.height + (b.tower?.height ?? 0);
    for (const wall of wallsOf(b.footprint)) {
      // Draw every number for every wall, so one sign never reshuffles the rest.
      const roll = rng.float();
      const kindRoll = rng.float();
      const slide = rng.range(-0.5, 0.5);
      const size = rng.float();
      const look = {
        label: rng.int(0, NEON_LABELS.length - 1),
        color: rng.int(0, 4),
        phase: rng.float(),
      };
      if (!facesStreet(b.footprint, lot, wall) || roll >= SIGN_CHANCE[b.district]) continue;

      if (kindRoll < 0.3 && b.height >= 10) {
        // A blade: side-on to the wall, near one end of it, readable along the street.
        const at = wall.length * 0.3 * Math.sign(slide || 1);
        signs.push({
          kind: 'blade',
          pos: offset(wall, at, 0.9),
          base: BLADE_BASE,
          facing: Math.atan2(wall.along.y, wall.along.x),
          width: 1.1,
          height: Math.min(5.5, b.height - BLADE_BASE - 0.5),
          ...look,
        });
      } else {
        const width = Math.min(wall.length * 0.7, 3.5 + 3 * size);
        signs.push({
          kind: 'board',
          pos: offset(wall, (wall.length - width) * slide * 0.8, 0.15),
          base: BOARD_BASE,
          facing: wall.facing,
          width,
          height: 1 + 0.3 * size,
          ...look,
        });
      }
    }

    // A big sign on the roof of some tall downtown buildings. Most face south, toward
    // the bridge, so they light up the skyline you see driving in.
    const roofRoll = rng.float();
    const sideRoll = rng.float();
    const look = {
      label: rng.int(0, NEON_LABELS.length - 1),
      color: rng.int(0, 4),
      phase: rng.float(),
    };
    if (b.district !== 'downtown' || top < ROOF_SIGN_MIN_HEIGHT || roofRoll >= ROOF_SIGN_CHANCE) {
      continue;
    }
    const walls = wallsOf(b.tower?.footprint ?? b.footprint);
    const wall = sideRoll < 0.6 ? walls[0] : walls[Math.floor(sideRoll * 4) % 4];
    if (!wall) continue;
    const width = Math.min(wall.length * 0.8, 14);
    signs.push({
      kind: 'roof',
      pos: offset(wall, 0, -0.6),
      base: top + 0.6,
      facing: wall.facing,
      width,
      height: width * 0.25,
      ...look,
    });
  }
  return signs;
}

/** The four walls of a footprint: south first, then east, north, west. */
function wallsOf(r: Rect): Wall[] {
  const cx = (r.minX + r.maxX) / 2;
  const cy = (r.minY + r.maxY) / 2;
  const w = r.maxX - r.minX;
  const d = r.maxY - r.minY;
  const wall = (mid: Vec2, length: number, out: Vec2): Wall => ({
    mid,
    length,
    facing: Math.atan2(out.y, out.x),
    along: { x: -out.y, y: out.x },
    out,
  });
  return [
    wall({ x: cx, y: r.minY }, w, { x: 0, y: -1 }),
    wall({ x: r.maxX, y: cy }, d, { x: 1, y: 0 }),
    wall({ x: cx, y: r.maxY }, w, { x: 0, y: 1 }),
    wall({ x: r.minX, y: cy }, d, { x: -1, y: 0 }),
  ];
}

/** True if the wall is at the edge of its block, looking onto the street. */
function facesStreet(f: Rect, lot: Rect, wall: Wall): boolean {
  if (wall.out.y < 0) return f.minY - lot.minY < STREET_DEPTH;
  if (wall.out.y > 0) return lot.maxY - f.maxY < STREET_DEPTH;
  if (wall.out.x > 0) return lot.maxX - f.maxX < STREET_DEPTH;
  return f.minX - lot.minX < STREET_DEPTH;
}

/** A point `along` meters along a wall from its middle and `out` meters in front of it. */
function offset(wall: Wall, along: number, out: number): Vec2 {
  return {
    x: wall.mid.x + wall.along.x * along + wall.out.x * out,
    y: wall.mid.y + wall.along.y * along + wall.out.y * out,
  };
}
