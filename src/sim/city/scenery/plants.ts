import { at, distance, dot, sub, type Polyline, type Rect, type Vec2 } from '../../geometry';
import { halfWidth } from '../../roads/profiles';
import type { Rng } from '../../rng';
import type { Tree } from '../props';
import type { RoadIndex } from './roadIndex';
import { surfaceAt, type Terrain } from './terrain';

/**
 * Trees outside the city blocks: a pine forest along the outer side of the highway (so
 * the drive round the ring isn't through empty land), a thinner belt of pines between
 * the highway and the city, leafy trees in the riverside park, and palms on the
 * promenade. No tree ever stands on a road, on the sand or in the water.
 */

export interface Plants {
  /** Pines: tall and narrow. */
  forest: Tree[];
  /** Leafy trees, drawn like the city's own street trees. */
  parkTrees: Tree[];
  palms: Tree[];
}

/** Trees sit on a loose grid this far apart (m), each nudged at random. */
const GRID = 10;
const JITTER = 4;
/** The forest starts this far beyond the highway's outer edge and ends here (m). */
const FOREST_NEAR = 7;
const FOREST_DENSE = 55;
const FOREST_FAR = 115;
/** Every tree keeps this far from any road surface (m). */
const ROAD_CLEARANCE = 6;
/** The riverside walk: no trees in this band north of the river bank (m). */
const WALK_FROM = 2;
const WALK_TO = 13;
const PALM_SPACING = 18;

export function buildPlants(
  ring: Polyline,
  city: Rect,
  terrain: Terrain,
  roads: RoadIndex,
  rng: Rng,
): Plants {
  const forest: Tree[] = [];
  const parkTrees: Tree[] = [];
  const reach = FOREST_FAR + halfWidth('highway');
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  const treeRng = rng.fork('forest');
  // Blocks have their own trees; keep the belt clear of the outer streets' far side.
  const keepOut = grow(city, halfWidth('local') + 8);

  for (let gx = Math.min(...xs) - reach; gx <= Math.max(...xs) + reach; gx += GRID) {
    for (let gy = Math.min(...ys) - reach; gy <= Math.max(...ys) + reach; gy += GRID) {
      // Draw every number first, so one tree's result never shifts the next.
      const pos = {
        x: gx + treeRng.range(-JITTER, JITTER),
        y: gy + treeRng.range(-JITTER, JITTER),
      };
      const roll = treeRng.float();
      const size = treeRng.float();
      if (inside(keepOut, pos) || surfaceAt(terrain, pos) !== 'land') continue;
      if (inside(terrain.promenade, pos) || roads.clearance(pos) < ROAD_CLEARANCE) continue;

      const beyond = outsideBy(ring, pos) - halfWidth('highway');
      if (beyond > 0) {
        // Outside the ring: thick beside the road, thinning out further away.
        if (beyond < FOREST_NEAR || beyond > FOREST_FAR) continue;
        if (roll < (beyond < FOREST_DENSE ? 0.8 : 0.4)) forest.push(pine(pos, size));
      } else if (pos.y < city.minY && pos.x > city.minX && pos.x < city.maxX) {
        // The riverside park, with a clear strip left for the walk along the bank.
        const fromBank = pos.y - terrain.riverNorthY;
        if (fromBank > WALK_FROM && fromBank < WALK_TO) continue;
        if (roll < 0.4) parkTrees.push(leafy(pos, size));
      } else if (roll < 0.3) {
        forest.push(pine(pos, size));
      }
    }
  }

  // Palms along the seaward edge of the promenade, between the lamps.
  const palms: Tree[] = [];
  const palmRng = rng.fork('palms');
  const p = terrain.promenade;
  for (let x = p.minX + PALM_SPACING / 2; x < p.maxX; x += PALM_SPACING) {
    const height = palmRng.range(7, 10);
    const nudge = palmRng.range(-2, 2);
    // Leave the way onto the pier open.
    if (Math.abs(x - terrain.pier.from.x) < terrain.pier.width) continue;
    palms.push({ pos: { x: x + nudge, y: p.maxY - 2.6 }, height, radius: 2.4 });
  }
  return { forest, parkTrees, palms };
}

const pine = (pos: Vec2, size: number): Tree => {
  const height = 9 + size * 8;
  return { pos, height, radius: height * 0.2 };
};

const leafy = (pos: Vec2, size: number): Tree => {
  const height = 6 + size * 5;
  return { pos, height, radius: height * 0.32 };
};

const grow = (r: Rect, by: number): Rect => ({
  minX: r.minX - by,
  maxX: r.maxX + by,
  minY: r.minY - by,
  maxY: r.maxY + by,
});

const inside = (r: Rect, p: Vec2): boolean =>
  p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;

/**
 * How far a point is outside a closed loop (m): positive outside, negative inside.
 * The distance is to the nearest piece of the loop.
 */
export function outsideBy(loop: Polyline, p: Vec2): number {
  let nearest = Infinity;
  let crossings = 0;
  for (let k = 1; k < loop.length; k++) {
    const a = at(loop, k - 1);
    const b = at(loop, k);
    nearest = Math.min(nearest, distanceToSegment(p, a, b));
    // Count how many loop edges a ray going east from p crosses: odd means inside.
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x)) {
      crossings++;
    }
  }
  return crossings % 2 === 1 ? -nearest : nearest;
}

function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, dot(sub(p, a), ab) / len2));
  return distance(p, { x: a.x + ab.x * t, y: a.y + ab.y * t });
}
