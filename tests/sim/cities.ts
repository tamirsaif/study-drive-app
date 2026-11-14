import { generateCity, type City } from '../../src/sim/city/generateCity';

/** A spread of seeds, numeric and text, that every city test runs on. */
export const SEEDS: ReadonlyArray<number | string> = [
  ...Array.from({ length: 16 }, (_, k) => k * 7919 + 1),
  'maple-42',
  'study',
  'road trip',
  '',
];

const cache = new Map<number | string, City>();

/** Generating a city takes ~40 ms, so each test file builds each seed once. */
export function cityFor(seed: number | string): City {
  let city = cache.get(seed);
  if (!city) {
    city = generateCity(seed);
    cache.set(seed, city);
  }
  return city;
}
