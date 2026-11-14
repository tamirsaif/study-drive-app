import type { TripRecord } from './persistence';

export interface Totals {
  seconds: number;
  trips: number;
  km: number;
}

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
  const sinceMonday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - sinceMonday);
  return d.getTime();
}

/** Study time, trips and distance since `from` (ms), counting trips that started then. */
export function totalsSince(history: readonly TripRecord[], from: number): Totals {
  const totals: Totals = { seconds: 0, trips: 0, km: 0 };
  for (const trip of history) {
    if (trip.startedAt < from) continue;
    totals.seconds += trip.studiedSeconds;
    totals.trips += 1;
    totals.km += trip.distanceKm;
  }
  return totals;
}

export function todayAndWeek(
  history: readonly TripRecord[],
  now: number,
): { today: Totals; week: Totals } {
  return {
    today: totalsSince(history, startOfDay(now)),
    week: totalsSince(history, startOfWeek(now)),
  };
}
