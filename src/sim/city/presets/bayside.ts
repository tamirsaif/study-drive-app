import { DEFAULT_CITY_CONFIG, type CityConfig } from '../config';
import type { BlockPaint } from '../districts';
import { generateCityFromPlan, type City } from '../generateCity';
import type { CellRange } from '../layout';
import { blankPlan, joinCells, paintCells, type CityPlan } from '../plan';

/**
 * Bayside: a ready-made city, written out by hand instead of made at random.
 *
 *   north   the sea, a sandy beach, a promenade and a pier
 *   NW      the stadium, with the Ferris wheel in a small park next to it
 *   middle  downtown, taller toward the centre, round one landmark tower
 *   around  shops, then apartments, then houses at the edges
 *   south   a river, crossed by the tall Skyline Bridge that runs from the highway
 *           straight up the main boulevard into downtown
 *
 * It uses the same plan format as the map editor (a grid, joined blocks and a paint
 * per square), plus a few settings a random city doesn't have: water, the bridge,
 * and exactly which streets meet the highway.
 */

/** One letter per grid square. The first row is the north edge, the last the south. */
const MAP = [
  'CCCCCCCzzCCCRRRS', // 15: the seafront
  'AAWWCCRRRRCCRRSS', // 14
  'AAWWRRRCCRRRPPSS', // 13
  'LLRRRCCCCCCRRRSS', // 12
  'SRRCCCDDDDCCRRRS', // 11
  'SRRCCDDDDDDCCRRS', // 10
  'SRRCDDDDDDDDCRPP', //  9
  'SRCCDDDTDDDDCRPP', //  8
  'SRCCDDDDzDDDCRRS', //  7
  'SOOCDDDDDDDDCRRS', //  6
  'SOOCCDDDDDDCCRRS', //  5
  'SRRCCCDDDDCCRRSS', //  4
  'SRRRCCCDDCCCRRSS', //  3
  'SSRRRLCDDCCRRPSS', //  2
  'SSRRRCCCCCCRRRSS', //  1
  'SSRRCCCCCCCCRRSS', //  0: the riverside
] as const;

const PAINTS: Record<string, BlockPaint> = {
  D: 'downtown',
  C: 'commercial',
  R: 'residential',
  S: 'suburban',
  P: 'park',
  L: 'parkingLot',
  z: 'plaza',
  T: 'tower',
  A: 'stadium',
  W: 'wheel',
  O: 'pond',
};

/** Squares joined into one big block (the streets between them are removed). */
const JOINED: CellRange[] = [
  { c0: 0, r0: 13, c1: 1, r1: 14 }, // stadium
  { c0: 2, r0: 13, c1: 3, r1: 14 }, // Ferris wheel park
  { c0: 0, r0: 12, c1: 1, r1: 12 }, // stadium car park
  { c0: 12, r0: 13, c1: 13, r1: 13 }, // seafront park
  { c0: 14, r0: 8, c1: 15, r1: 9 }, // east park
  { c0: 1, r0: 5, c1: 2, r1: 6 }, // pond park
];

const SIZE = MAP.length;

function buildPlan(): CityPlan {
  let plan: CityPlan = { ...blankPlan(SIZE, SIZE, 2026), name: 'Bayside' };
  for (const range of JOINED) plan = joinCells(plan, range);
  MAP.forEach((row, index) => {
    const r = SIZE - 1 - index;
    [...row].forEach((letter, c) => {
      const paint = PAINTS[letter];
      if (!paint) throw new Error(`Bayside map: unknown letter "${letter}"`);
      plan = paintCells(plan, { c0: c, r0: r, c1: c, r1: r }, paint);
    });
  });
  return plan;
}

export const BAYSIDE_PLAN: CityPlan = buildPlan();

export const BAYSIDE_CONFIG: CityConfig = {
  ...DEFAULT_CITY_CONFIG,
  cols: SIZE,
  rows: SIZE,
  // Room for the sea to the north (the highway crosses it offshore) and the river
  // to the south.
  highwayGaps: { north: 330, south: 420 },
  // Nine ways between the highway and the city, on every main street but the seafront.
  interchangeLines: { south: [4, 8, 12], east: [4, 8, 12], west: [4, 8, 12] },
  exitNames: {
    'south:4': 'Riverside West',
    'south:8': 'Skyline Bridge · Downtown',
    'south:12': 'Riverside East',
    'west:4': 'Old Town',
    'west:8': 'Midtown West',
    'west:12': 'Stadium · Beach',
    'east:4': 'Garden District',
    'east:8': 'Midtown East',
    'east:12': 'Harbor · Beach',
  },
  bridge: { side: 'south', line: 8, peak: 14 },
  skylineBoost: 2.1,
  waterfront: { promenadeWidth: 10, beachDepth: 75, riverNear: 90, riverFar: 250 },
};

let built: City | null = null;

/** The Bayside city. Built once: it is always the same. */
export function baysideCity(): City {
  built ??= generateCityFromPlan(BAYSIDE_PLAN, BAYSIDE_CONFIG);
  return built;
}
