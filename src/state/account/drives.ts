import type { RoutePreference } from '../../sim/routing/randomWalk';
import type { CityChoice } from '../cityPlanStorage';
import type { TimeOfDay, Traffic, Weather } from '../persistence';

/**
 * One finished drive, as saved to your account. Times are in ms since 1970 (local
 * wall clock), durations in seconds, distance in kilometers.
 */
export interface DriveRecord {
  id: string;
  startedAt: number;
  plannedMinutes: number;
  /** Seconds actually studied (paused time doesn't count). */
  studiedSeconds: number;
  distanceKm: number;
  /** True when the car parked at the end of the timer, false when ended early. */
  completed: boolean;
  city: CityChoice;
  timeOfDay: TimeOfDay;
  weather: Weather;
  traffic: Traffic;
  route: RoutePreference;
}

/** A drive before it's saved: the server gives it its id. */
export type NewDrive = Omit<DriveRecord, 'id'>;

/** Newest first, the order the dashboard lists them in. */
export function newestFirst(drives: readonly DriveRecord[]): DriveRecord[] {
  return [...drives].sort((a, b) => b.startedAt - a.startedAt);
}
