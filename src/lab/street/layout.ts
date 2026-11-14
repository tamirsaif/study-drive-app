import type { Rect, Vec2 } from '../../sim/geometry';
import { createRng, type Rng } from '../../sim/rng';
import { BUILDINGS, type BuildingSpec, type PropName } from './models';

/**
 * Where everything on the night test street goes: one long main street with two
 * cross streets, buildings along both sides, lamps, neon signs and props, and a
 * distant skyline. Pure TypeScript (no Three.js) so it can be tested in Node.
 *
 * Map coordinates as in the sim: x east, y north, meters. The main street runs
 * east–west along y = 0; "facing" is the sim heading (0 = east, PI/2 = north) that
 * a building's or sign's front points toward.
 */

export const STREET = {
  /** The main street is drawn from x = −halfLength to +halfLength. */
  halfLength: 240,
  /** Four lanes of 3.5 m: two each way. */
  laneWidth: 3.5,
  roadHalfWidth: 7,
  sidewalkWidth: 5,
  curbHeight: 0.15,
  crossStreets: [-70, 90],
  crossHalfWidth: 6,
  /** Cross streets run north and south this far from the main street. */
  crossLength: 150,
} as const;

/** Distance from a street's centre line to the building fronts. */
export const BUILDING_LINE = STREET.roadHalfWidth + STREET.sidewalkWidth;
/** Half the width of an intersection, sidewalks included: no buildings in there. */
const CROSS_CLEAR = STREET.crossHalfWidth + STREET.sidewalkWidth;

const NORTH = Math.PI / 2;
const SOUTH = -Math.PI / 2;
const EAST = 0;
const WEST = Math.PI;

export interface BuildingPlacement {
  /** Index into BUILDINGS. */
  model: number;
  /** Middle of the front edge, on the building line. */
  pos: Vec2;
  facing: number;
  /** Stretch of the model: x across the front, y up, z depth. */
  scale: { x: number; y: number; z: number };
  /** 0–1, for per-building variety in the shaders (which windows are lit, tints). */
  variant: number;
}

export type SignKind = 'board' | 'blade' | 'roof';

export interface SignPlacement {
  kind: SignKind;
  /** Middle of the sign's bottom edge. Blades stick out from the facade. */
  pos: Vec2;
  /** Height of the bottom edge above the ground (m). */
  base: number;
  /** Which way the sign's readable face points. */
  facing: number;
  width: number;
  height: number;
  /** Index into SIGN_NAMES. */
  label: number;
  /** Index into the neon colour palette. */
  color: number;
  /** 0–1: where in its slow brightness cycle this sign starts. */
  phase: number;
}

export interface PropPlacement {
  kind: PropName;
  pos: Vec2;
  /** Height above the ground (AC units hang on walls). */
  base: number;
  facing: number;
}

/** A plain box far away, for the skyline. */
export interface SkylineBlock {
  center: Vec2;
  width: number;
  depth: number;
  height: number;
}

export interface StreetLayout {
  buildings: BuildingPlacement[];
  signs: SignPlacement[];
  props: PropPlacement[];
  skyline: SkylineBlock[];
}

/** Invented shop names for the neon signs: no real brands. */
export const SIGN_NAMES = [
  'NOODLE ORBIT',
  'KAIRO DELI',
  'LUMEN HOTEL',
  'OHM REPAIR',
  'NEBULA BAR',
  'PIXEL TEA',
  'ZEN ARCADE',
  'MIDNIGHT RAMEN',
  'VOLT CAFE',
  'ECHO KARAOKE',
  'NOVA PHARMACY',
  'ORBITAL',
  '24 HR',
  'OPEN',
  'SYNTH',
  'HOTEL',
] as const;

/** Number of neon colours (the palette itself lives with the renderer). */
export const SIGN_COLORS = 5;

/** A straight row of building fronts. */
interface Frontage {
  /** Start of the row on the building line, then direction along it. */
  from: Vec2;
  along: Vec2;
  length: number;
  facing: number;
}

/** Builds the whole street. The same seed always gives the same street. */
export function buildStreetLayout(seed = 'night-street'): StreetLayout {
  const rng = createRng(seed);
  const buildings = frontages().flatMap((f, i) => fillFrontage(f, rng.fork(`row${i}`)));
  return {
    buildings,
    signs: placeSigns(buildings, rng.fork('signs')),
    props: [
      ...placeLamps(),
      ...placeStreetProps(rng.fork('props')),
      ...placeWallUnits(buildings, rng.fork('ac')),
    ],
    skyline: placeSkyline(rng.fork('skyline')),
  };
}

/**
 * The rows of building fronts: both sides of the main street (with gaps at the
 * cross streets), and both sides of each cross street beyond the main street's rows.
 */
function frontages(): Frontage[] {
  const rows: Frontage[] = [];
  const edges = [
    -STREET.halfLength,
    ...STREET.crossStreets.flatMap((x) => [x - CROSS_CLEAR, x + CROSS_CLEAR]),
    STREET.halfLength,
  ];
  for (let i = 0; i < edges.length; i += 2) {
    const a = edges[i] as number;
    const b = edges[i + 1] as number;
    rows.push({
      from: { x: a, y: BUILDING_LINE },
      along: { x: 1, y: 0 },
      length: b - a,
      facing: SOUTH,
    });
    rows.push({
      from: { x: b, y: -BUILDING_LINE },
      along: { x: -1, y: 0 },
      length: b - a,
      facing: NORTH,
    });
  }
  // Cross streets start past the deepest main-street building (about 32 m deep).
  const start = BUILDING_LINE + 34;
  const length = STREET.crossLength - start;
  for (const x of STREET.crossStreets) {
    for (const side of [1, -1]) {
      const y0 = side * start;
      rows.push({
        from: { x: x - CROSS_CLEAR, y: y0 },
        along: { x: 0, y: side },
        length,
        facing: EAST,
      });
      rows.push({
        from: { x: x + CROSS_CLEAR, y: y0 + side * length },
        along: { x: 0, y: -side },
        length,
        facing: WEST,
      });
    }
  }
  return rows;
}

/**
 * Lines a row with buildings of varied models, widths and heights, with small gaps
 * between them. The last building is narrowed to fit, or left out if it can't.
 */
function fillFrontage(row: Frontage, rng: Rng): BuildingPlacement[] {
  const placed: BuildingPlacement[] = [];
  let cursor = rng.range(0, 2);
  while (cursor < row.length) {
    const model = pickModel(rng);
    const spec = BUILDINGS[model] as BuildingSpec;
    let sx = rng.range(0.85, 1.25);
    const room = row.length - cursor;
    if (spec.width * sx > room) {
      sx = room / spec.width;
      if (sx < 0.7) break;
    }
    const width = spec.width * sx;
    const mid = cursor + width / 2;
    // A few buildings stand a little back from the line, so the row isn't a flat wall.
    const setback = rng.chance(0.25) ? rng.range(0.5, 2.5) : 0;
    const inward = { x: -Math.cos(row.facing), y: -Math.sin(row.facing) };
    placed.push({
      model,
      pos: {
        x: row.from.x + row.along.x * mid + inward.x * setback,
        y: row.from.y + row.along.y * mid + inward.y * setback,
      },
      facing: row.facing,
      scale: {
        x: sx,
        y: spec.name === 'shops' ? rng.range(0.9, 1.3) : rng.range(0.75, 1.4),
        z: rng.range(0.9, 1.15),
      },
      variant: rng.float(),
    });
    cursor += width + rng.range(0.4, 2);
  }
  return placed;
}

function pickModel(rng: Rng): number {
  const total = BUILDINGS.reduce((sum, b) => sum + b.weight, 0);
  let r = rng.float() * total;
  for (let i = 0; i < BUILDINGS.length; i++) {
    r -= (BUILDINGS[i] as BuildingSpec).weight;
    if (r < 0) return i;
  }
  return BUILDINGS.length - 1;
}

/** The building's footprint on the map (all buildings face along an axis). */
export function footprint(b: BuildingPlacement): Rect {
  const spec = BUILDINGS[b.model] as BuildingSpec;
  const halfW = (spec.width * b.scale.x) / 2;
  const depth = spec.depth * b.scale.z;
  const f = { x: Math.round(Math.cos(b.facing)), y: Math.round(Math.sin(b.facing)) };
  // Corners: front left/right at ±halfW across, back corners `depth` behind.
  const across = { x: -f.y, y: f.x };
  const xs = [b.pos.x + across.x * halfW, b.pos.x - across.x * halfW];
  const ys = [b.pos.y + across.y * halfW, b.pos.y - across.y * halfW];
  xs.push(...xs.map((x) => x - f.x * depth));
  ys.push(...ys.map((y) => y - f.y * depth));
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

/** The point on a building's front at `offset` meters across from its middle. */
function frontPoint(b: BuildingPlacement, offset: number, out = 0): Vec2 {
  const f = { x: Math.cos(b.facing), y: Math.sin(b.facing) };
  return { x: b.pos.x - f.y * offset + f.x * out, y: b.pos.y + f.x * offset + f.y * out };
}

/**
 * Neon: most buildings get a board over the shopfront, many get blade signs sticking
 * out over the sidewalk (the ones you see down the street), and some tall ones get a
 * big rooftop sign.
 */
function placeSigns(buildings: BuildingPlacement[], rng: Rng): SignPlacement[] {
  const signs: SignPlacement[] = [];
  const add = (sign: Omit<SignPlacement, 'label' | 'color' | 'phase'>): void => {
    signs.push({
      ...sign,
      label: rng.int(0, SIGN_NAMES.length - 1),
      color: rng.int(0, SIGN_COLORS - 1),
      phase: rng.float(),
    });
  };
  for (const b of buildings) {
    const spec = BUILDINGS[b.model] as BuildingSpec;
    const width = spec.width * b.scale.x;
    const height = spec.height * b.scale.y;
    if (rng.chance(0.75)) {
      const w = Math.min(width * 0.7, rng.range(5, 10));
      add({
        kind: 'board',
        pos: frontPoint(b, rng.range(-0.15, 0.15) * width, 0.15),
        base: rng.range(4.4, 5.2),
        facing: b.facing,
        width: w,
        height: w * 0.18,
      });
    }
    const blades = height > 14 ? rng.int(0, 2) : 0;
    for (let i = 0; i < blades; i++) {
      // Blades face along the street, so they're read by cars coming toward them.
      const side = rng.chance(0.5) ? 1 : -1;
      const h = rng.range(4, 7);
      add({
        kind: 'blade',
        pos: frontPoint(b, side * rng.range(0.25, 0.45) * width, 0.9),
        base: rng.range(6.5, Math.max(7, Math.min(height - h - 1, 18))),
        facing: b.facing + side * (Math.PI / 2),
        width: 1.4,
        height: h,
      });
    }
    if (height > 60 && rng.chance(0.4)) {
      const w = width * 0.6;
      add({
        kind: 'roof',
        pos: frontPoint(b, 0, -2),
        base: height + 0.5,
        facing: b.facing,
        width: w,
        height: w * 0.22,
      });
    }
  }
  return signs;
}

/** Street lamps every 30 m along both curbs, leaving the intersections clear. */
function placeLamps(): PropPlacement[] {
  const lamps: PropPlacement[] = [];
  const curb = STREET.roadHalfWidth + 0.6;
  const clear = (x: number): boolean =>
    STREET.crossStreets.every((cx) => Math.abs(x - cx) >= CROSS_CLEAR + 2);
  for (let x = -STREET.halfLength + 10; x <= STREET.halfLength - 10; x += 30) {
    // Staggered: the south side is offset half a spacing.
    if (clear(x)) lamps.push({ kind: 'lamp', pos: { x, y: curb }, base: 0, facing: SOUTH });
    if (clear(x + 15)) {
      lamps.push({ kind: 'lamp', pos: { x: x + 15, y: -curb }, base: 0, facing: NORTH });
    }
  }
  for (const cx of STREET.crossStreets) {
    for (let y = BUILDING_LINE + 20; y < STREET.crossLength; y += 32) {
      lamps.push({
        kind: 'lamp',
        pos: { x: cx - STREET.crossHalfWidth - 0.6, y },
        base: 0,
        facing: EAST,
      });
      lamps.push({
        kind: 'lamp',
        pos: { x: cx + STREET.crossHalfWidth + 0.6, y: -y },
        base: 0,
        facing: WEST,
      });
    }
  }
  return lamps;
}

/** Benches along the sidewalks, and barriers and bollards at the corners. */
function placeStreetProps(rng: Rng): PropPlacement[] {
  const props: PropPlacement[] = [];
  const mid = STREET.roadHalfWidth + STREET.sidewalkWidth * 0.62;
  for (let x = -STREET.halfLength + 20; x < STREET.halfLength - 20; x += rng.range(25, 45)) {
    if (STREET.crossStreets.some((cx) => Math.abs(x - cx) < CROSS_CLEAR + 3)) continue;
    const side = rng.chance(0.5) ? 1 : -1;
    props.push({
      kind: 'bench',
      pos: { x, y: side * mid },
      base: STREET.curbHeight,
      facing: side > 0 ? SOUTH : NORTH,
    });
  }
  for (const cx of STREET.crossStreets) {
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        // Bollards round each corner, a barrier where roadworks would be.
        const corner = {
          x: cx + sx * (STREET.crossHalfWidth + 0.5),
          y: sy * (STREET.roadHalfWidth + 0.5),
        };
        for (let k = 1; k <= 3; k++) {
          props.push({
            kind: 'bollard',
            pos: { x: corner.x + sx * k * 1.4, y: corner.y },
            base: STREET.curbHeight,
            facing: 0,
          });
        }
      }
    }
    props.push({
      kind: 'barrier',
      pos: { x: cx + 2, y: STREET.crossLength - 40 },
      base: 0,
      facing: SOUTH,
    });
    props.push({
      kind: 'barrier',
      pos: { x: cx - 2, y: STREET.crossLength - 40 },
      base: 0,
      facing: SOUTH,
    });
  }
  return props;
}

/** Air-conditioning units hanging on the older buildings' walls. */
function placeWallUnits(buildings: BuildingPlacement[], rng: Rng): PropPlacement[] {
  const units: PropPlacement[] = [];
  for (const b of buildings) {
    const spec = BUILDINGS[b.model] as BuildingSpec;
    if (spec.name !== 'midrise' && spec.name !== 'slab') continue;
    const width = spec.width * b.scale.x;
    const height = Math.min(spec.height * b.scale.y, 30);
    const count = rng.int(2, 6);
    for (let i = 0; i < count; i++) {
      units.push({
        kind: 'acUnit',
        pos: frontPoint(b, rng.range(-0.42, 0.42) * width, 0.35),
        // Hung under a window: floors are 3.2 m, the window sill about 1 m up.
        base: 3.2 * rng.int(2, Math.max(2, Math.floor(height / 3.2) - 1)) + 0.2,
        facing: b.facing,
      });
    }
  }
  return units;
}

/**
 * Far-away towers seen above and between the street's buildings. They're plain
 * boxes with lit windows, all drawn at once, so they cost almost nothing.
 */
function placeSkyline(rng: Rng): SkylineBlock[] {
  const blocks: SkylineBlock[] = [];
  for (let i = 0; i < 260; i++) {
    const angle = rng.float() * Math.PI * 2;
    const r = rng.range(260, 900);
    const center = { x: Math.cos(angle) * r * 1.3, y: Math.sin(angle) * r };
    // Keep the street's own area clear.
    if (Math.abs(center.y) < 200 && Math.abs(center.x) < STREET.halfLength + 60) continue;
    const tall = rng.chance(0.2);
    blocks.push({
      center,
      width: rng.range(20, 50),
      depth: rng.range(20, 50),
      height: tall ? rng.range(140, 260) : rng.range(40, 130),
    });
  }
  return blocks;
}
