/**
 * What each person wears. The simulation gives every person 32 random bits (`look`);
 * this turns them into a build, hair, clothes and colours. It's a fixed mapping, not
 * new randomness: the same person always looks the same.
 *
 * The style numbers must match the shader (peopleMaterial.ts):
 *   hair:   0 short, 1 long, 2 ponytail, 3 buzz cut, 4 baseball cap, 5 beanie
 *   top:    0 T-shirt, 1 long-sleeved shirt, 2 hoodie, 3 open jacket, 4 coat, 5 dress
 *   bottom: 0 trousers or jeans, 1 shorts, 2 skirt
 *   extras: +1 backpack, +2 shoulder bag, +4 umbrella
 *   pattern (of the top): 0 plain, 1 stripes, 2 check, 3 a print on the chest
 */

export interface Look {
  /** 0 a masculine build, 1 a feminine one. */
  fem: number;
  girth: number;
  /** Height multiplier on top of the simulation's size. */
  height: number;
  hair: number;
  top: number;
  bottom: number;
  extras: number;
  pattern: number;
  /** 0 dark shoes to 1 white trainers. */
  shoeTone: number;
  skin: string;
  hairColor: string;
  topColor: string;
  bottomColor: string;
  accent: string;
}

const SKIN = [
  '#f1d0b8',
  '#e6b593',
  '#d79f79',
  '#c48862',
  '#a86e4b',
  '#8a5739',
  '#6c412b',
  '#4e2e1f',
];
const HAIR = [
  '#16110e',
  '#241913',
  '#33241a',
  '#4b3322',
  '#6a4a2e',
  '#94693f',
  '#c09a62',
  '#8d8a86',
  '#d6d2ca',
  '#6e2c19',
];
/** Dark hair is most common. */
const HAIR_WEIGHTS = [5, 6, 5, 4, 3, 2, 1.2, 0.8, 0.5, 0.6];
const TOPS = [
  '#ecebe7',
  '#1d1e21',
  '#2f3d55',
  '#6f7e8e',
  '#8f2a2a',
  '#2e5737',
  '#c09a2b',
  '#d38ea2',
  '#4d6587',
  '#b3ab9d',
  '#4a382c',
  '#e0d9ca',
  '#2b6a86',
  '#7d5793',
  '#c4642c',
  '#5a5f66',
];
const DENIM = ['#273550', '#3c5273', '#6580a6'];
const TROUSERS = ['#1b1b1d', '#4c4843', '#857a66', '#bdb096', '#383d43', '#4a3326', '#2e3a2c'];
const SKIRTS = ['#1b1b1d', '#5a2a35', '#2f3d55', '#8b7a62', '#6e6e73'];
const ACCENTS = [
  '#18181a',
  '#7a1f24',
  '#22385c',
  '#2e4d38',
  '#c09a2b',
  '#d6d1c4',
  '#5a3a24',
  '#3f6f8f',
];

/** A tiny random-number stream from the 32 bits (xorshift), for picking. */
function stream(bits: number): () => number {
  let s = bits >>> 0 || 0x9e3779b9;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function pick<T>(items: readonly T[], r: number): T {
  return items[Math.min(items.length - 1, Math.floor(r * items.length))] as T;
}

/** Picks an index with the given weights. */
function weighted(weights: readonly number[], r: number): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = r * total;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i] as number;
    if (x < 0) return i;
  }
  return weights.length - 1;
}

/**
 * @param raining umbrellas come out in the rain, and fewer people wear shorts.
 */
export function lookFor(bits: number, raining: boolean): Look {
  const r = stream(bits);
  // Warm the stream up so neighbouring seeds don't start alike.
  r();
  r();
  const feminine = r() < 0.5;
  const fem = feminine ? 0.85 + 0.15 * r() : 0.15 * r();
  const g = r();
  const girth = 0.93 + g * g * 0.32;
  const height = feminine ? 0.95 : 1;

  const hair = feminine
    ? weighted([20, 45, 25, 0, 4, 6], r())
    : weighted([66, 4, 2, 12, 10, 6], r());
  const top = weighted(feminine ? [32, 18, 14, 14, 12, 10] : [36, 22, 16, 15, 11, 0], r());
  const shortsChance = raining ? 0.03 : 0.12;
  let bottom = 0;
  const b = r();
  if (top !== 5) {
    if (feminine && b < 0.2) bottom = 2;
    else if (b > 1 - shortsChance) bottom = 1;
  }
  const denim = r() < 0.55;
  const bottomColor =
    bottom === 2 ? pick(SKIRTS, r()) : denim ? pick(DENIM, r()) : pick(TROUSERS, r());
  const pattern = top <= 2 ? weighted([66, 12, 10, 12], r()) : 0;

  let extras = 0;
  if (r() < 0.15) extras += 1;
  if (r() < (feminine ? 0.3 : 0.08)) extras += 2;
  if (raining && r() < 0.7) extras += 4;

  return {
    fem,
    girth,
    height,
    hair,
    top,
    bottom,
    extras,
    pattern,
    shoeTone: r() < 0.45 ? 0.95 : 0.15 * r(),
    skin: pick(SKIN, r()),
    hairColor: HAIR[weighted(HAIR_WEIGHTS, r())] as string,
    topColor: pick(TOPS, r()),
    bottomColor,
    accent: pick(ACCENTS, r()),
  };
}
