import type { City } from '../city/generateCity';
import { at, distance, dot, fromHeading, pointAlong, type Polyline, type Vec2 } from '../geometry';
import { CAR_MODELS, carStyleFromRoll } from '../vehicles/catalog';

/**
 * Checks that the car's body never touches a parked car while it pulls in or out of
 * a spot. The route is only a line for the car's middle, so this sweeps the car's
 * rectangle along that line and tests it against every parked car nearby.
 */

/** The player's sedan, bumper to bumper and mirror-less width (m). */
export const PLAYER_LENGTH = 4.75;
export const PLAYER_WIDTH = 1.85;
/** The body's middle sits this far ahead of the point the route follows (m). */
const BODY_AHEAD = 0.25;
/** Room to spare on every side, so the car never looks like it brushes past (m). */
export const CLEARANCE_MARGIN = 0.2;
/** How often the rectangle is tested along the path (m). */
const SWEEP_STEP = 0.4;

/** A car-sized rectangle on the ground. */
export interface Footprint {
  pos: Vec2;
  heading: number;
  length: number;
  width: number;
}

/** Parked cars sorted into a grid of square cells, so a check only looks nearby. */
export class FootprintIndex {
  private readonly cells = new Map<string, Footprint[]>();

  constructor(all: readonly Footprint[]) {
    for (const f of all) {
      const key = cellKey(f.pos.x, f.pos.y);
      const list = this.cells.get(key);
      if (list) list.push(f);
      else this.cells.set(key, [f]);
    }
  }

  /** Footprints whose middle is within one cell of `p`. */
  near(p: Vec2): Footprint[] {
    const cx = Math.floor(p.x / CELL);
    const cy = Math.floor(p.y / CELL);
    const out: Footprint[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = this.cells.get(`${cx + dx},${cy + dy}`);
        if (list) out.push(...list);
      }
    }
    return out;
  }
}

/**
 * Grid cell size (m). Bigger than a car's reach plus the margin, so two cars that
 * touch are always in the same or neighbouring cells.
 */
const CELL = 10;
const cellKey = (x: number, y: number): string => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;

const indexCache = new WeakMap<City, FootprintIndex>();

/** Every parked car in the city as a rectangle, worked out once per city. */
export function parkedFootprints(city: City): FootprintIndex {
  let index = indexCache.get(city);
  if (!index) {
    index = new FootprintIndex(
      city.props.parkedCars.map((car) => {
        const model = at(CAR_MODELS, carStyleFromRoll(car.style).model);
        return { pos: car.pos, heading: car.heading, length: model.length, width: model.width };
      }),
    );
    indexCache.set(city, index);
  }
  return index;
}

/** True if the player's car, driven along `path`, stays clear of every parked car. */
export function pathIsClear(
  path: Polyline,
  obstacles: FootprintIndex,
  margin = CLEARANCE_MARGIN,
): boolean {
  if (path.length < 2) return true;
  let length = 0;
  for (let k = 1; k < path.length; k++) length += distance(at(path, k - 1), at(path, k));
  for (let s = 0; s <= length + 1e-9; s += SWEEP_STEP) {
    const { pos, dir } = pointAlong(path, Math.min(s, length));
    const body: Footprint = {
      pos: { x: pos.x + dir.x * BODY_AHEAD, y: pos.y + dir.y * BODY_AHEAD },
      heading: Math.atan2(dir.y, dir.x),
      length: PLAYER_LENGTH + 2 * margin,
      width: PLAYER_WIDTH + 2 * margin,
    };
    for (const o of obstacles.near(body.pos)) if (rectanglesOverlap(body, o)) return false;
  }
  return true;
}

/** Separating-axis test for two rotated rectangles. */
export function rectanglesOverlap(a: Footprint, b: Footprint): boolean {
  const axes = [
    fromHeading(a.heading),
    fromHeading(a.heading + Math.PI / 2),
    fromHeading(b.heading),
    fromHeading(b.heading + Math.PI / 2),
  ];
  const gap = { x: b.pos.x - a.pos.x, y: b.pos.y - a.pos.y };
  for (const axis of axes) {
    const reachA = halfExtent(a, axis);
    const reachB = halfExtent(b, axis);
    if (Math.abs(dot(gap, axis)) > reachA + reachB) return false;
  }
  return true;
}

/** Half the rectangle's shadow on an axis. */
function halfExtent(r: Footprint, axis: Vec2): number {
  const along = fromHeading(r.heading);
  const across = fromHeading(r.heading + Math.PI / 2);
  return (Math.abs(dot(along, axis)) * r.length) / 2 + (Math.abs(dot(across, axis)) * r.width) / 2;
}
