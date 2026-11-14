/**
 * Seeded random numbers. Every random choice in the simulation goes through here,
 * so the same seed always rebuilds the same city and route (reproducible bugs, stable tests).
 */

export type Seed = number | string;

export interface Rng {
  /** The 32-bit number this generator started from. */
  readonly seed: number;
  /** Uniform float in [0, 1). */
  float(): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [min, max], both ends included. */
  int(min: number, max: number): number;
  /** True with probability p. */
  chance(p: number): boolean;
  /** One element of a non-empty array. */
  pick<T>(items: readonly T[]): T;
  /** Shuffles a copy of the array (Fisher–Yates). */
  shuffle<T>(items: readonly T[]): T[];
  /**
   * An independent generator for one named step ("merges", "parking", ...).
   * It depends only on this seed and the label, not on how many numbers were drawn,
   * so adding draws in one step never changes the results of another.
   */
  fork(label: string): Rng;
}

/** FNV-1a string hash followed by a murmur3-style mix so similar strings spread out. */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Turns any seed the user can type into a 32-bit unsigned integer. */
export function normalizeSeed(seed: Seed): number {
  if (typeof seed === 'number' && Number.isInteger(seed)) return seed >>> 0;
  return hashString(String(seed));
}

/**
 * mulberry32: a tiny, fast generator with 32 bits of state.
 * Plenty for procedural content; not for cryptography.
 */
export function createRng(seed: Seed): Rng {
  const start = normalizeSeed(seed);
  let state = start;

  const float = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => min + Math.floor(float() * (max - min + 1));

  return {
    seed: start,
    float,
    range: (min, max) => min + float() * (max - min),
    int,
    chance: (p) => float() < p,
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) throw new Error('rng.pick: empty array');
      return items[int(0, items.length - 1)] as T;
    },
    shuffle<T>(items: readonly T[]): T[] {
      const out = items.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(0, i);
        [out[i], out[j]] = [out[j] as T, out[i] as T];
      }
      return out;
    },
    fork: (label) => createRng(hashString(`${start}:${label}`)),
  };
}
