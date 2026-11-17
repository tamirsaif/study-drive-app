import { distance, type Rect, type Vec2 } from '../geometry';
import { SIDEWALK_WIDTH } from '../roads/profiles';
import type { ParkingSpot } from '../roads/types';
import type { Rng } from '../rng';
import type { Block } from './districts';
import { onLandmark, type Landmark } from './landmarks';
import { distanceToPaths, type Park } from './parkPaths';

/**
 * Street furniture and life: trees, streetlights and parked cars. Placed here (not in
 * the renderer) so the rules can be tested: nothing stands in the road, lights are
 * evenly spaced, and parked cars only use spots that trips never start or end in.
 */

export interface Tree {
  pos: Vec2;
  /** Meters. */
  height: number;
  /** Crown radius (m). */
  radius: number;
}

export interface StreetLight {
  pos: Vec2;
  /** Direction the lamp arm points (towards the road), radians. */
  heading: number;
  /** Height of the ground under the pole (m), for lamps on a bridge. Usually absent. */
  base?: number;
}

export interface ParkedCar {
  pos: Vec2;
  heading: number;
  spotId: number;
  /** A roll in [0, 1) that fixes the car type and paint (see vehicles/catalog.ts). */
  style: number;
}

export interface Props {
  trees: Tree[];
  lights: StreetLight[];
  parkedCars: ParkedCar[];
}

/** Trees in parks sit on a loose grid this far apart (m). */
const PARK_TREE_SPACING = 11;
/** Street trees along residential and suburban sidewalks (m apart). */
const STREET_TREE_SPACING = 14;
/** Plazas: trees this far in from the lot edge, this far apart (m). */
const PLAZA_TREE_INSET = 5;
const PLAZA_TREE_SPACING = 12;
/** Room between a path's edge and a tree trunk (m). */
const PATH_TREE_GAP = 1.8;
/** Streetlights along every block's sidewalk (m apart). */
const LIGHT_SPACING = 32;
/** Keep props this far from block corners, clear of crossings (m). */
const CORNER_CLEARANCE = 9;
/** Share of curb and lot spots with a parked car. */
const CURB_OCCUPANCY = 0.35;
const LOT_OCCUPANCY = 0.55;
/** No streetlight or tree stands this close to a car park's driveway (m). */
const DRIVEWAY_CLEARANCE = 4.5;

export function buildProps(
  blocks: readonly Block[],
  parking: readonly ParkingSpot[],
  rng: Rng,
  landmarks: readonly Landmark[] = [],
  parks: readonly Park[] = [],
): Props {
  const trees: Tree[] = [];
  const lights: StreetLight[] = [];
  // Car park driveways must stay open: from the street lane to the lot's front aisle.
  const driveways = new Map<number, [Vec2, Vec2]>();
  for (const spot of parking) {
    const a = spot.approach?.[1];
    const b = spot.approach?.[2];
    if (spot.lotId !== null && a && b) driveways.set(spot.lotId, [a, b]);
  }
  const onDriveway = (p: Vec2): boolean =>
    [...driveways.values()].some(([a, b]) => distanceToSegment(p, a, b) < DRIVEWAY_CLEARANCE);
  const treeRng = rng.fork('trees');
  const lightRng = rng.fork('lights');

  for (const block of blocks) {
    const lot = block.lot;
    // A pond park is a park with water in the middle: same trees, none in the pond.
    const pond = landmarks.find((l) => l.blockId === block.id && l.kind === 'pond');
    // A Ferris wheel stands in a little park of its own.
    const wheel = landmarks.find((l) => l.blockId === block.id && l.kind === 'wheel');
    // Trees keep their trunks and low branches clear of the footpaths, lamps and benches.
    const park = parks.find((p) => p.blockId === block.id);
    const offPath = (pos: Vec2): boolean =>
      !park ||
      (distanceToPaths(park, pos) > park.width / 2 + PATH_TREE_GAP &&
        [...park.lamps, ...park.benches].every((f) => distance(f.pos, pos) > 2.5));
    if (block.use === 'park' || pond || wheel) {
      // A loose grid with jitter and gaps reads as a natural park.
      const inset = 4;
      for (let x = lot.minX + inset; x <= lot.maxX - inset; x += PARK_TREE_SPACING) {
        for (let y = lot.minY + inset; y <= lot.maxY - inset; y += PARK_TREE_SPACING) {
          const jitterX = treeRng.range(-3, 3);
          const jitterY = treeRng.range(-3, 3);
          const keep = treeRng.chance(0.7);
          const height = treeRng.range(6, 11);
          if (!keep) continue;
          const pos = {
            x: clamp(x + jitterX, lot.minX + 2, lot.maxX - 2),
            y: clamp(y + jitterY, lot.minY + 2, lot.maxY - 2),
          };
          if (pond && onLandmark(pond, pos, 4)) continue;
          if (wheel && onLandmark(wheel, pos, 10)) continue;
          if (!offPath(pos)) continue;
          trees.push({ pos, height, radius: height * 0.32 });
        }
      }
    }

    // A plaza gets a square of trees round its edge, leaving the middle open.
    if (landmarks.some((l) => l.blockId === block.id && l.kind === 'plaza')) {
      for (const side of sides(shrinkRect(lot, PLAZA_TREE_INSET))) {
        for (const { pos } of along(side, PLAZA_TREE_SPACING, PLAZA_TREE_SPACING / 2)) {
          const height = treeRng.range(6, 8);
          if (!offPath(pos)) continue;
          trees.push({ pos, height, radius: height * 0.3 });
        }
      }
    }

    // Sidewalk positions run along the middle of the sidewalk on each side of the block.
    const walk = expand(lot, SIDEWALK_WIDTH / 2);
    const leafy = block.district === 'residential' || block.district === 'suburban';
    for (const side of sides(walk)) {
      for (const { pos, outward } of along(side, LIGHT_SPACING, lightRng.range(0, LIGHT_SPACING))) {
        if (!onDriveway(pos)) lights.push({ pos, heading: Math.atan2(outward.y, outward.x) });
      }
      if (!leafy || block.use !== 'buildings') continue;
      for (const { pos } of along(
        side,
        STREET_TREE_SPACING,
        treeRng.range(0, STREET_TREE_SPACING),
      )) {
        const keep = treeRng.chance(0.6);
        const height = treeRng.range(5, 8);
        // Leave room around streetlights.
        if (!keep || onDriveway(pos) || lights.some((l) => distance(l.pos, pos) < 4)) continue;
        trees.push({ pos, height, radius: height * 0.3 });
      }
    }
  }

  // Parked cars. Trips only use curb spots, so curb cars are taken from a fixed set the
  // trip planner is told to avoid (see occupiedSpots).
  const carRng = rng.fork('parked');
  const parkedCars: ParkedCar[] = [];
  for (const spot of parking) {
    const occupied = carRng.chance(spot.kind === 'curb' ? CURB_OCCUPANCY : LOT_OCCUPANCY);
    const style = carRng.float();
    if (occupied) parkedCars.push({ pos: spot.pos, heading: spot.heading, spotId: spot.id, style });
  }
  return { trees, lights, parkedCars };
}

/** Ids of parking spots with a car already in them. */
export function occupiedSpots(props: Props): Set<number> {
  return new Set(props.parkedCars.map((c) => c.spotId));
}

interface Side {
  from: Vec2;
  to: Vec2;
  /** Unit vector from the block towards the street on this side. */
  outward: Vec2;
}

/** The four sides of a rectangle, each with the direction facing away from it. */
function sides(r: Rect): Side[] {
  return [
    { from: { x: r.minX, y: r.minY }, to: { x: r.maxX, y: r.minY }, outward: { x: 0, y: -1 } },
    { from: { x: r.maxX, y: r.minY }, to: { x: r.maxX, y: r.maxY }, outward: { x: 1, y: 0 } },
    { from: { x: r.maxX, y: r.maxY }, to: { x: r.minX, y: r.maxY }, outward: { x: 0, y: 1 } },
    { from: { x: r.minX, y: r.maxY }, to: { x: r.minX, y: r.minY }, outward: { x: -1, y: 0 } },
  ];
}

/** Evenly spaced points along a side, starting at `offset`, clear of the corners. */
function along(side: Side, spacing: number, offset: number): Array<{ pos: Vec2; outward: Vec2 }> {
  const length = distance(side.from, side.to);
  const out: Array<{ pos: Vec2; outward: Vec2 }> = [];
  for (
    let d = CORNER_CLEARANCE + (offset % spacing);
    d <= length - CORNER_CLEARANCE;
    d += spacing
  ) {
    const t = d / length;
    out.push({
      pos: {
        x: side.from.x + (side.to.x - side.from.x) * t,
        y: side.from.y + (side.to.y - side.from.y) * t,
      },
      outward: side.outward,
    });
  }
  return out;
}

const expand = (r: Rect, by: number): Rect => ({
  minX: r.minX - by,
  maxX: r.maxX + by,
  minY: r.minY - by,
  maxY: r.maxY + by,
});

const shrinkRect = (r: Rect, by: number): Rect => expand(r, -by);

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Shortest distance from p to the segment a–b. */
function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}
