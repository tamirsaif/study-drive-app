import { describe, expect, it } from 'vitest';
import type { TripRecord } from '../../src/state/persistence';
import { startOfDay, startOfWeek, todayAndWeek } from '../../src/state/totals';

/** Local-time timestamp, so the tests mean the same in any time zone. */
const at = (y: number, m: number, d: number, h = 12): number => new Date(y, m - 1, d, h).getTime();

const trip = (startedAt: number, minutes: number): TripRecord => ({
  id: String(startedAt),
  startedAt,
  plannedMinutes: minutes,
  studiedSeconds: minutes * 60,
  distanceKm: minutes / 2,
  completed: true,
});

describe('totals', () => {
  it('finds the start of the day and of the week (Monday)', () => {
    expect(startOfDay(at(2026, 11, 13, 15))).toBe(at(2026, 11, 13, 0));
    // 13 Nov 2026 is a Friday; that week started Monday 9 Nov.
    expect(startOfWeek(at(2026, 11, 13))).toBe(at(2026, 11, 9, 0));
    // A Sunday still belongs to the week that started the Monday before.
    expect(startOfWeek(at(2026, 11, 15))).toBe(at(2026, 11, 9, 0));
    expect(startOfWeek(at(2026, 11, 16))).toBe(at(2026, 11, 16, 0));
  });

  it('adds up today and this week', () => {
    const history = [
      trip(at(2026, 11, 8), 90), // last Sunday: previous week
      trip(at(2026, 11, 9, 9), 25), // Monday
      trip(at(2026, 11, 12, 23), 50), // yesterday, late
      trip(at(2026, 11, 13, 0), 25), // just after midnight today
      trip(at(2026, 11, 13, 14), 60),
    ];
    const { today, week } = todayAndWeek(history, at(2026, 11, 13, 18));
    expect(today).toEqual({ seconds: 85 * 60, trips: 2, km: 42.5 });
    expect(week.trips).toBe(4);
    expect(week.seconds).toBe(160 * 60);
  });
});
