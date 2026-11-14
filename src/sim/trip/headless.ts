import type { TripStats } from './trip';
import { Trip, type TripOptions } from './trip';

export interface HeadlessOptions extends TripOptions {
  /** How often the fake "frame" asks the trip to catch up (seconds). */
  frameDt?: number;
  /** Simulates a hidden tab: no updates at all between these trip times. */
  hiddenFrom?: number;
  hiddenUntil?: number;
}

export interface TripResult {
  duration: number;
  /** Trip time when the car came to rest in its spot, or null if it never did. */
  arrivalTime: number | null;
  /** arrivalTime − duration (s). Negative = early. */
  error: number;
  distance: number;
  stats: TripStats;
  spotId: number | null;
}

/** Give up this long after the timer if the car still hasn't parked. */
const OVERTIME = 120;

/**
 * Runs a whole trip with a fake clock, as fast as the CPU allows (a 3-hour trip takes a
 * fraction of a second). This is what the pacing tests use.
 */
export function runTrip(options: HeadlessOptions): TripResult {
  const trip = new Trip(options);
  const frameDt = options.frameDt ?? 1;
  const end = options.duration + OVERTIME;
  for (let t = 0; t <= end && trip.phase !== 'parked'; t += frameDt) {
    const hidden =
      options.hiddenFrom !== undefined &&
      options.hiddenUntil !== undefined &&
      t >= options.hiddenFrom &&
      t < options.hiddenUntil;
    if (!hidden) trip.advanceTo(t);
  }
  trip.advanceTo(end);
  return {
    duration: options.duration,
    arrivalTime: trip.arrivalTime,
    error: (trip.arrivalTime ?? Infinity) - options.duration,
    distance: trip.distance,
    stats: { ...trip.stats },
    spotId: trip.spot?.id ?? null,
  };
}
