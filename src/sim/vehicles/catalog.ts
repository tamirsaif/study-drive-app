/**
 * The cars you see on the street: which types exist, how big they are, how common
 * each one is, and which paint colours each type comes in.
 *
 * Plain data, so adding a car type is adding an entry. The simulation only decides
 * *which* car something is (from one random roll); how it is drawn lives in
 * src/render/cars.
 */

export type CarKind =
  'sedan' | 'hatchback' | 'crossover' | 'suv' | 'pickup' | 'van' | 'luxury' | 'coupe' | 'taxi';

export type PaintName =
  | 'white'
  | 'pearl'
  | 'silver'
  | 'grey'
  | 'graphite'
  | 'black'
  | 'navy'
  | 'blue'
  | 'red'
  | 'burgundy'
  | 'green'
  | 'sand'
  | 'orange'
  | 'teal'
  | 'yellow';

/** Paint colours (sRGB hex). Kept a little muted: real paint is rarely pure colour. */
export const PAINTS: Record<PaintName, string> = {
  white: '#e9ebec',
  pearl: '#d9d4c7',
  silver: '#aeb4bb',
  grey: '#6f757c',
  graphite: '#3a3f46',
  black: '#15171a',
  navy: '#1d2f4f',
  blue: '#2f62a3',
  red: '#a3201f',
  burgundy: '#5c1a22',
  green: '#2f4a3a',
  sand: '#a89878',
  orange: '#c5611f',
  teal: '#22707a',
  yellow: '#e2b418',
};

export const PAINT_NAMES = Object.keys(PAINTS) as PaintName[];

export interface CarModel {
  kind: CarKind;
  /** Bumper to bumper, mirrors excluded, and roof height (m). */
  length: number;
  width: number;
  height: number;
  /** How common this type is, relative to the others. */
  share: number;
  /** How common each paint is on this type (missing paints never appear). */
  paints: Partial<Record<PaintName, number>>;
}

/** What most everyday cars are painted: mostly white, black and greys, some colour. */
const EVERYDAY: Partial<Record<PaintName, number>> = {
  white: 20,
  pearl: 5,
  silver: 12,
  grey: 13,
  graphite: 9,
  black: 13,
  navy: 5,
  blue: 8,
  red: 7,
  burgundy: 2,
  green: 2,
  sand: 2,
  orange: 1,
  teal: 1,
};

/**
 * Roughly the mix on a North American city street: crossovers and SUVs lead, then
 * sedans and pickups, with a few vans, luxury cars, coupes and taxis.
 */
export const CAR_MODELS: readonly CarModel[] = [
  { kind: 'sedan', length: 4.7, width: 1.82, height: 1.45, share: 22, paints: EVERYDAY },
  {
    kind: 'hatchback',
    length: 4.2,
    width: 1.78,
    height: 1.48,
    share: 9,
    paints: { ...EVERYDAY, red: 12, blue: 12, orange: 5, teal: 5, yellow: 2 },
  },
  { kind: 'crossover', length: 4.55, width: 1.85, height: 1.66, share: 22, paints: EVERYDAY },
  {
    kind: 'suv',
    length: 4.95,
    width: 1.96,
    height: 1.82,
    share: 12,
    paints: { ...EVERYDAY, black: 22, green: 5, sand: 5 },
  },
  {
    kind: 'pickup',
    length: 5.35,
    width: 1.98,
    height: 1.86,
    share: 13,
    paints: { ...EVERYDAY, red: 11, green: 5, sand: 4, orange: 3 },
  },
  {
    kind: 'van',
    length: 5.2,
    width: 1.98,
    height: 2.25,
    share: 8,
    paints: { white: 60, silver: 12, grey: 8, yellow: 6, blue: 6, graphite: 5, red: 3 },
  },
  {
    kind: 'luxury',
    length: 5.05,
    width: 1.9,
    height: 1.46,
    share: 6,
    paints: { black: 34, graphite: 16, silver: 18, pearl: 14, navy: 10, burgundy: 8 },
  },
  {
    kind: 'coupe',
    length: 4.45,
    width: 1.86,
    height: 1.31,
    share: 4,
    paints: { red: 24, yellow: 8, blue: 16, orange: 10, black: 16, white: 12, grey: 8, teal: 6 },
  },
  { kind: 'taxi', length: 4.7, width: 1.82, height: 1.45, share: 4, paints: { yellow: 1 } },
];

/** Which car something is: indexes into CAR_MODELS and PAINT_NAMES. */
export interface CarStyle {
  model: number;
  paint: number;
}

/** Picks the entry a roll in [0, 1) lands on, and how far through that entry (0–1). */
function weightedPick(weights: readonly number[], roll: number): [index: number, rest: number] {
  const total = weights.reduce((a, b) => a + b, 0);
  let at = Math.min(Math.max(roll, 0), 0.999999) * total;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i] as number;
    if (at < w) return [i, at / w];
    at -= w;
  }
  return [weights.length - 1, 0];
}

/**
 * Turns one random roll in [0, 1) into a car type and a paint. The roll first picks
 * the type; how far it landed inside that type's slice then picks the paint. One
 * roll (rather than two) means a car's whole look fits in a single number.
 */
export function carStyleFromRoll(roll: number): CarStyle {
  const [model, rest] = weightedPick(
    CAR_MODELS.map((m) => m.share),
    roll,
  );
  const paints = (CAR_MODELS[model] as CarModel).paints;
  const [paint] = weightedPick(
    PAINT_NAMES.map((name) => paints[name] ?? 0),
    rest,
  );
  return { model, paint };
}
