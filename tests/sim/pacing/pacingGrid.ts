import { generateCity, type City } from '../../../src/sim/city/generateCity';
import { createRng } from '../../../src/sim/rng';
import { ROUTE_PREFERENCES, type RoutePreference } from '../../../src/sim/routing/randomWalk';
import { runTrip, type TripResult } from '../../../src/sim/trip/headless';
import type { TrafficLevel } from '../../../src/sim/traffic/levels';
import type { Delay } from '../../../src/sim/trip/trip';

/** Trips are spread over this many cities (generating 100 cities would dominate the run). */
export const GRID_CITIES = 10;
export const GRID_SEEDS = 100;

const cities = new Map<number, City>();
function cityFor(seed: number): City {
  let city = cities.get(seed);
  if (!city) {
    city = generateCity(seed);
    cities.set(seed, city);
  }
  return city;
}

/**
 * Random forced stops, like red lights or a traffic jam: 5–60 s each, at least 90 s
 * apart, all finished 2.5 minutes before the end. Sometimes one short stop (up to 8 s)
 * happens about 2 minutes before the end, over before the final minute. Nothing stops the car in the
 * final minute: that is a product rule (Phase 7 keeps lights green for the player
 * then), because no driver could make up a stop that late without speeding.
 */
export function randomDelays(seed: number, duration: number): Delay[] {
  const rng = createRng(`delays:${seed}:${duration}`);
  const delays: Delay[] = [];
  const count = Math.max(1, Math.round(duration / 600));
  let t = rng.range(20, 90);
  for (let k = 0; k < count; k++) {
    const length = rng.range(5, 60);
    if (t + length > duration - LONG_STOPS_END) break;
    delays.push({ at: t, duration: length });
    t += length + rng.range(90, Math.max(120, duration / count));
  }
  if (rng.chance(0.5)) {
    // Starts 90–130 s before the end; with braking to the line, it's over by the last minute.
    delays.push({ at: duration - rng.range(90, 130), duration: rng.range(2, 8) });
  }
  return delays;
}

/** Long stops must be over this many seconds before the end. */
export const LONG_STOPS_END = 150;

export interface GridRow {
  seed: number;
  minutes: number;
  preference: string;
  result: TripResult;
}

/** Every seed × preference for one trip length, with random delays. */
export function runGrid(minutes: number): GridRow[] {
  const rows: GridRow[] = [];
  for (let seed = 0; seed < GRID_SEEDS; seed++) {
    for (const preference of ROUTE_PREFERENCES) {
      const duration = minutes * 60;
      const result = runTrip({
        city: cityFor(seed % GRID_CITIES),
        duration,
        preference,
        seed,
        delays: randomDelays(seed, duration),
      });
      rows.push({ seed, minutes, preference, result });
    }
  }
  return rows;
}

/**
 * Trips in traffic: real lights and AI cars instead of random forced stops. Traffic
 * costs far more CPU than an empty city, so these grids use fewer seeds.
 */
export function runTrafficGrid(
  minutes: number,
  traffic: TrafficLevel,
  seeds: number,
  preferences: readonly RoutePreference[] = ROUTE_PREFERENCES,
  pedestrians = 0,
): GridRow[] {
  const rows: GridRow[] = [];
  for (let seed = 0; seed < seeds; seed++) {
    for (const preference of preferences) {
      const result = runTrip({
        city: cityFor(seed % GRID_CITIES),
        duration: minutes * 60,
        preference,
        seed: 1000 + seed,
        traffic,
        pedestrians,
      });
      rows.push({ seed, minutes, preference, result });
    }
  }
  return rows;
}
