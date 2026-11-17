import { at, vec, type Polyline, type Rect, type Vec2 } from '../../geometry';
import { halfWidth } from '../../roads/profiles';
import type { CityConfig, WaterfrontConfig } from '../config';
import type { StreetLayout } from '../layout';

/**
 * The shape of the land in a waterfront city: the sea to the north with a sandy beach
 * in a cove, and a river to the south. Roads are always at height 0; water sits a
 * little lower, so every road that crosses water is a bridge without any extra rules.
 *
 *            sea
 *   ───┐  ~~~~~~~~~~~~  ┌───   coast (a sea wall on each headland)
 *      │    sand        │
 *      └────────────────┘      top of the beach, next to the promenade
 *        the city grid
 *   ──────────────────────     river, north bank
 *   ~~~~~~~~ river ~~~~~~~
 *   ──────────────────────     river, south bank
 */

/** Height of the water surface (m). Land and roads are at 0. */
export const WATER_LEVEL = -1.6;
/** Depth the sand slopes down to, and the bottom of the sea walls (m). */
export const SEABED = -3.4;
/** The map is treated as this big in every direction (m): far beyond the fog. */
const FAR = 4000;
/** The beach reaches this far past the city's outer streets on each side (m). */
const BEACH_OVERHANG = 40;
/** The headlands' sea wall stands this far out from the top of the beach (m). */
const COAST_OFFSET = 46;
const BEACH_STEPS = 48;
/** The pier at the end of the main boulevard (m). */
const PIER_LENGTH = 120;
const PIER_WIDTH = 8;

export type Surface = 'land' | 'sand' | 'water';

export interface Terrain {
  /** Flat land, as counter-clockwise polygons. Everything outside them is water. */
  land: Polyline[];
  /** Lines where the land drops straight into the water. */
  seawalls: Polyline[];
  /** The sand: a strip sloping from `top` (height 0) down to `bottom` (at SEABED). */
  beach: { top: Polyline; bottom: Polyline };
  /** The paved walk between the north street and the sand. */
  promenade: Rect;
  pier: { from: Vec2; to: Vec2; width: number };
  /** Numbers the lines above were made from, kept for quick "what is here?" checks. */
  beachTopY: number;
  coastY: number;
  beachMinX: number;
  beachMaxX: number;
  beachDepth: number;
  riverNorthY: number;
  riverSouthY: number;
}

export function buildTerrain(layout: StreetLayout, config: CityConfig): Terrain {
  const water = config.waterfront as WaterfrontConfig;
  const minX = at(layout.xs, 0);
  const maxX = at(layout.xs, layout.cols);
  const minY = at(layout.ys, 0);
  const maxY = at(layout.ys, layout.rows);
  const streetEdge = halfWidth('local');

  const beachTopY = maxY + streetEdge + water.promenadeWidth;
  const coastY = beachTopY + COAST_OFFSET;
  const beachMinX = minX - BEACH_OVERHANG;
  const beachMaxX = maxX + BEACH_OVERHANG;
  const riverNorthY = minY - water.riverNear;
  const riverSouthY = minY - water.riverFar;

  const terrain: Terrain = {
    land: [
      [
        vec(-FAR, riverNorthY),
        vec(FAR, riverNorthY),
        vec(FAR, coastY),
        vec(beachMaxX, coastY),
        vec(beachMaxX, beachTopY),
        vec(beachMinX, beachTopY),
        vec(beachMinX, coastY),
        vec(-FAR, coastY),
      ],
      [vec(-FAR, -FAR), vec(FAR, -FAR), vec(FAR, riverSouthY), vec(-FAR, riverSouthY)],
    ],
    seawalls: [
      [vec(-FAR, riverNorthY), vec(FAR, riverNorthY)],
      [vec(-FAR, riverSouthY), vec(FAR, riverSouthY)],
      [vec(-FAR, coastY), vec(beachMinX, coastY), vec(beachMinX, beachTopY)],
      [vec(beachMaxX, beachTopY), vec(beachMaxX, coastY), vec(FAR, coastY)],
    ],
    beach: { top: [], bottom: [] },
    promenade: { minX: beachMinX, maxX: beachMaxX, minY: maxY + streetEdge, maxY: beachTopY },
    pier: { from: vec(0, 0), to: vec(0, 0), width: PIER_WIDTH },
    beachTopY,
    coastY,
    beachMinX,
    beachMaxX,
    beachDepth: water.beachDepth,
    riverNorthY,
    riverSouthY,
  };

  for (let k = 0; k <= BEACH_STEPS; k++) {
    const x = beachMinX + ((beachMaxX - beachMinX) * k) / BEACH_STEPS;
    terrain.beach.top.push(vec(x, beachTopY));
    terrain.beach.bottom.push(vec(x, beachTopY + sandReach(terrain, x)));
  }

  // The pier carries on from the middle arterial (the boulevard), out over the sea.
  const middle = at(layout.xs, Math.round(layout.cols / 2));
  terrain.pier = {
    from: vec(middle, beachTopY),
    to: vec(middle, beachTopY + PIER_LENGTH),
    width: PIER_WIDTH,
  };
  return terrain;
}

/**
 * How far the sand slope runs out from the top of the beach at this x (m). It is
 * longer in the middle of the cove, which gives the waterline a gentle curve.
 */
export function sandReach(t: Terrain, x: number): number {
  const share = (x - t.beachMinX) / (t.beachMaxX - t.beachMinX);
  return t.beachDepth * (0.85 + 0.3 * Math.sin(Math.PI * Math.min(1, Math.max(0, share))));
}

/** Where the dry sand ends at this x: the y of the waterline. */
export function waterlineY(t: Terrain, x: number): number {
  return t.beachTopY + sandReach(t, x) * (WATER_LEVEL / SEABED);
}

/** What is under a point on the map: flat land, dry sand, or water. */
export function surfaceAt(t: Terrain, p: Vec2): Surface {
  if (p.y < t.riverNorthY) return p.y > t.riverSouthY ? 'water' : 'land';
  if (p.x <= t.beachMinX || p.x >= t.beachMaxX) return p.y < t.coastY ? 'land' : 'water';
  if (p.y <= t.beachTopY) return 'land';
  return p.y < waterlineY(t, p.x) ? 'sand' : 'water';
}

/** Distance from a point on land to the nearest water or sand (m). */
export function distanceToShore(t: Terrain, p: Vec2): number {
  if (p.y <= t.riverSouthY) return t.riverSouthY - p.y;
  const inCove = p.x > t.beachMinX && p.x < t.beachMaxX;
  const toSea = inCove
    ? t.beachTopY - p.y
    : Math.min(t.coastY - p.y, Math.hypot(coveGap(t, p.x), Math.max(0, t.beachTopY - p.y)));
  return Math.max(0, Math.min(toSea, p.y - t.riverNorthY));
}

/** How far outside the cove an x is (m); the beach is beside a headland, not only ahead. */
function coveGap(t: Terrain, x: number): number {
  return x <= t.beachMinX ? t.beachMinX - x : x - t.beachMaxX;
}
