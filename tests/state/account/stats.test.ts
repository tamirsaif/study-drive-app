import { describe, expect, it } from 'vitest';
import type { DriveRecord } from '../../../src/state/account/drives';
import {
  addDays,
  favourites,
  lastDays,
  startOfDay,
  streaks,
  totalsSince,
} from '../../../src/state/account/stats';

const NOW = new Date(2026, 10, 24, 15, 0).getTime(); // a Tuesday afternoon
const TODAY = startOfDay(NOW);

function drive(daysAgo: number, minutes: number, extra: Partial<DriveRecord> = {}): DriveRecord {
  return {
    id: `${daysAgo}-${minutes}-${Math.random()}`,
    startedAt: addDays(TODAY, -daysAgo) + 10 * 3600_000,
    plannedMinutes: minutes,
    studiedSeconds: minutes * 60,
    distanceKm: minutes / 5,
    completed: true,
    city: 'bayside',
    timeOfDay: 'night',
    weather: 'clear',
    traffic: 'light',
    route: 'normal',
    ...extra,
  };
}

describe('dashboard stats', () => {
  it('adds up time, drives and distance since a moment', () => {
    const t = totalsSince([drive(0, 25), drive(0, 50), drive(3, 25)], TODAY);
    expect(t).toEqual({ seconds: 75 * 60, drives: 2, km: 15 });
  });

  it('counts the current streak, kept alive until today ends', () => {
    expect(streaks([drive(1, 25), drive(2, 25)], NOW)).toEqual({
      current: 2,
      best: 2,
      studiedToday: false,
    });
    expect(streaks([drive(0, 25), drive(1, 25), drive(2, 25)], NOW).current).toBe(3);
    expect(streaks([drive(2, 25), drive(3, 25)], NOW).current).toBe(0);
  });

  it('finds the best streak and ignores days under five minutes', () => {
    const drives = [drive(10, 25), drive(11, 25), drive(12, 25), drive(0, 2)];
    expect(streaks(drives, NOW)).toEqual({ current: 0, best: 3, studiedToday: false });
  });

  it('gives seven day bars ending today', () => {
    const bars = lastDays([drive(0, 25), drive(6, 50), drive(7, 90)], NOW);
    expect(bars).toHaveLength(7);
    expect(bars[6]).toEqual({ day: TODAY, seconds: 1500 });
    expect(bars[0]?.seconds).toBe(3000);
  });

  it('picks the most used settings, newest wins a tie', () => {
    expect(favourites([])).toBeNull();
    const fav = favourites([
      drive(3, 25, { weather: 'rain' }),
      drive(2, 25, { weather: 'fog' }),
      drive(1, 50, { weather: 'fog' }),
      drive(0, 50, { weather: 'rain' }),
    ]);
    expect(fav?.minutes).toBe(50);
    expect(fav?.weather).toBe('rain');
  });
});
