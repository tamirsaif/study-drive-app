import { distance, type Rect, type Vec2 } from '../geometry';
import { SIDEWALK_WIDTH } from '../roads/profiles';
import type { ParkingSpot } from '../roads/types';
import type { Rng } from '../rng';
import type { Block } from './districts';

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
}

export interface ParkedCar {
  pos: Vec2;
  heading: number;
  spotId: number;
  /** 0–1, picks a colour from the renderer's palette. */
  color: number;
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
/** Streetlights along every block's sidewalk (m apart). */
const LIGHT_SPACING = 32;
/** Keep props this far from block corners, clear of crossings (m). */
const CORNER_CLEARANCE = 9;
/** Share of curb and lot spots with a parked car. */
const CURB_OCCUPANCY = 0.35;
const LOT_OCCUPANCY = 0.55;

export function buildProps(
  blocks: readonly Block[],
  parking: readonly ParkingSpot[],
  rng: Rng,
): Props {
  const trees: Tree[] = [];
  const lights: StreetLight[] = [];
  const treeRng = rng.fork('trees');
  const lightRng = rng.fork('lights');

  for (const block of blocks) {
    const lot = block.lot;
    if (block.use === 'park') {
      // A loose grid with jitter and gaps reads as a natural park.
      const inset = 4;
      for (let x = lot.minX + inset; x <= lot.maxX - inset; x += PARK_TREE_SPACING) {
        for (let y = lot.minY + inset; y <= lot.maxY - inset; y += PARK_TREE_SPACING) {
          const jitterX = treeRng.range(-3, 3);
          const jitterY = treeRng.range(-3, 3);
          const keep = treeRng.chance(0.7);
          const height = treeRng.range(6, 11);
          if (!keep) continue;
          trees.push({
            pos: {
              x: clamp(x + jitterX, lot.minX + 2, lot.maxX - 2),
              y: clamp(y + jitterY, lot.minY + 2, lot.maxY - 2),
            },
            height,
            radius: height * 0.32,
          });
        }
      }
    }

    // Sidewalk positions run along the middle of the sidewalk on each side of the block.
    const walk = expand(lot, SIDEWALK_WIDTH / 2);
    const leafy = block.district === 'residential' || block.district === 'suburban';
    for (const side of sides(walk)) {
      for (const { pos, outward } of along(side, LIGHT_SPACING, lightRng.range(0, LIGHT_SPACING))) {
        lights.push({ pos, heading: Math.atan2(outward.y, outward.x) });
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
        if (!keep || lights.some((l) => distance(l.pos, pos) < 4)) continue;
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
    const color = carRng.float();
    if (occupied) parkedCars.push({ pos: spot.pos, heading: spot.heading, spotId: spot.id, color });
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

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
