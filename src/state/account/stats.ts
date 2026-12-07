import type { RoutePreference } from '../../sim/routing/randomWalk';
import type { TimeOfDay, Traffic, Weather } from '../persistence';
import type { DriveRecord } from './drives';

/**
 * The numbers on the dashboard, worked out from your list of drives. Plain functions
 * of (drives, now) so they're easy to test. Days are local calendar days.
 */

export interface Totals {
  seconds: number;
  drives: number;
  km: number;
}

/** A day only counts towards a streak once you've studied at least this long. */
export const STREAK_MIN_SECONDS = 5 * 60;

/** Midnight at the start of the given moment's day, in local time. */
export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Midnight on Monday of the given moment's week, in local time. */
export function startOfWeek(ms: number): number {
  const d = new Date(startOfDay(ms));
  // getDay(): Sunday = 0 … Saturday = 6. Days since Monday:
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** Midnight `days` calendar days after `dayStart` (negative goes back). DST-safe. */
export function addDays(dayStart: number, days: number): number {
  const d = new Date(dayStart);
  d.setDate(d.getDate() + days);
  return startOfDay(d.getTime());
}

/** Study time, drives and distance for drives that started at or after `from` (ms). */
export function totalsSince(drives: readonly DriveRecord[], from: number): Totals {
  const totals: Totals = { seconds: 0, drives: 0, km: 0 };
  for (const drive of drives) {
    if (drive.startedAt < from) continue;
    totals.seconds += drive.studiedSeconds;
    totals.drives += 1;
    totals.km += drive.distanceKm;
  }
  return totals;
}

/** Seconds studied on each local day, keyed by that day's midnight. */
function secondsByDay(drives: readonly DriveRecord[]): Map<number, number> {
  const days = new Map<number, number>();
  for (const drive of drives) {
    const day = startOfDay(drive.startedAt);
    days.set(day, (days.get(day) ?? 0) + drive.studiedSeconds);
  }
  return days;
}

export interface Streaks {
  /** Days in a row up to today. Today not studied yet doesn't break it until midnight. */
  current: number;
  best: number;
  studiedToday: boolean;
}

export function streaks(drives: readonly DriveRecord[], now: number): Streaks {
  const counted = new Set(
    [...secondsByDay(drives)].filter(([, s]) => s >= STREAK_MIN_SECONDS).map(([day]) => day),
  );
  const today = startOfDay(now);
  const studiedToday = counted.has(today);

  // Current: count back from today (or from yesterday if today isn't done yet).
  let current = 0;
  for (let day = studiedToday ? today : addDays(today, -1); counted.has(day);) {
    current += 1;
    day = addDays(day, -1);
  }

  // Best: the longest run of back-to-back days anywhere in the history.
  let best = 0;
  for (const day of counted) {
    if (counted.has(addDays(day, -1))) continue; // not the start of a run
    let length = 1;
    while (counted.has(addDays(day, length))) length += 1;
    best = Math.max(best, length);
  }
  return { current, best, studiedToday };
}

export interface DayBar {
  /** Midnight at the start of the day. */
  day: number;
  seconds: number;
}

/** Study time for each of the last `count` days, oldest first, ending today. */
export function lastDays(drives: readonly DriveRecord[], now: number, count = 7): DayBar[] {
  const byDay = secondsByDay(drives);
  const today = startOfDay(now);
  const bars: DayBar[] = [];
  for (let k = count - 1; k >= 0; k--) {
    const day = addDays(today, -k);
    bars.push({ day, seconds: byDay.get(day) ?? 0 });
  }
  return bars;
}

export interface Favourites {
  minutes: number;
  timeOfDay: TimeOfDay;
  weather: Weather;
  traffic: Traffic;
  route: RoutePreference;
}

/**
 * The settings you pick most often. Ties go to the one used most recently, so a new
 * habit wins over an old one. Null until there's at least one drive.
 */
export function favourites(drives: readonly DriveRecord[]): Favourites | null {
  if (drives.length === 0) return null;
  const sorted = [...drives].sort((a, b) => a.startedAt - b.startedAt);
  return {
    minutes: mostCommon(sorted.map((d) => d.plannedMinutes)),
    timeOfDay: mostCommon(sorted.map((d) => d.timeOfDay)),
    weather: mostCommon(sorted.map((d) => d.weather)),
    traffic: mostCommon(sorted.map((d) => d.traffic)),
    route: mostCommon(sorted.map((d) => d.route)),
  };
}

/** The most frequent value; on a tie, the one seen last (values are oldest first). */
function mostCommon<T>(values: readonly T[]): T {
  const counts = new Map<T, number>();
  let best = values[0] as T;
  let bestCount = 0;
  for (const value of values) {
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (count >= bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}
