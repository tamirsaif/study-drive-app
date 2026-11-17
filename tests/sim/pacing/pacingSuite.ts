import { describe, expect, it } from 'vitest';
import { MAX_ACCEL, MAX_DECEL } from '../../../src/sim/pacing/controller';
import { ROUTE_PREFERENCES, type RoutePreference } from '../../../src/sim/routing/randomWalk';
import type { TrafficLevel } from '../../../src/sim/traffic/levels';
import { GRID_SEEDS, runGrid, runTrafficGrid, type GridRow } from './pacingGrid';

/** The product promise: the car parks within this many seconds of the timer. */
const TOLERANCE = 2;

/**
 * The pacing grid for one trip length: 100 seeds × every route preference, each with
 * random forced stops. Every single trip must park within ±2 s, never speed, and never
 * brake or accelerate harder than the comfort limits.
 */
export function describePacingGrid(minutes: number): void {
  describe(`pacing: ${minutes}-minute trips`, () => {
    const rows = runGrid(minutes);

    it(`runs ${GRID_SEEDS} seeds × ${ROUTE_PREFERENCES.length} preferences`, () => {
      expect(rows).toHaveLength(GRID_SEEDS * ROUTE_PREFERENCES.length);
      for (const p of ROUTE_PREFERENCES) expect(rows.some((r) => r.preference === p)).toBe(true);
      expect(rows.reduce((n, r) => n + r.result.stats.delaysServed, 0)).toBeGreaterThan(GRID_SEEDS);
    });

    it('parks every trip within ±2 s of the timer', () => {
      const late = rows.filter((r) => !(Math.abs(r.result.error) <= TOLERANCE));
      expect(
        late.map((r) => `seed ${r.seed} ${r.preference}: ${r.result.error.toFixed(2)} s`),
      ).toEqual([]);
    });

    it('never goes over a speed or curve limit', () => {
      for (const r of rows) expect(r.result.stats.maxOverspeed).toBeLessThanOrEqual(1e-9);
    });

    it('keeps acceleration and braking within the comfort limits', () => {
      for (const r of rows) {
        expect(r.result.stats.maxAccel).toBeLessThanOrEqual(MAX_ACCEL + 1e-9);
        expect(r.result.stats.maxDecel).toBeLessThanOrEqual(MAX_DECEL + 1e-9);
      }
    });
  });
}

/** Stops in the final 2.5 minutes must stay short (s). */
const LATE_WAIT_LIMIT = 10;

/**
 * The pacing grid in traffic. On top of the usual promises: traffic really happened,
 * and the final-minute rule held, so nothing held the car up in the last minute and
 * no stop in the final 2.5 minutes was long.
 */
export function describeTrafficGrid(
  minutes: number,
  traffic: TrafficLevel,
  seeds: number,
  preferences: readonly RoutePreference[] = ROUTE_PREFERENCES,
  pedestrians = 0,
): void {
  const people = pedestrians > 0 ? ' with pedestrians' : '';
  describe(`pacing in ${traffic} traffic${people}: ${minutes}-minute trips`, () => {
    const rows = runTrafficGrid(minutes, traffic, seeds, preferences, pedestrians);
    const label = (r: GridRow) => `seed ${r.seed} ${r.preference}`;

    it(`runs ${seeds} seeds × ${preferences.length} preferences, with real stops`, () => {
      expect(rows).toHaveLength(seeds * preferences.length);
      const stops = rows.reduce((n, r) => n + r.result.stats.trafficStops, 0);
      expect(stops).toBeGreaterThan(rows.length * (minutes >= 10 ? 1 : 0.5));
    });

    it('parks every trip within ±2 s of the timer', () => {
      const late = rows.filter((r) => !(Math.abs(r.result.error) <= TOLERANCE));
      expect(late.map((r) => `${label(r)}: ${r.result.error.toFixed(2)} s`)).toEqual([]);
    });

    it('lets nothing hold the car up in the last minute, and keeps late stops short', () => {
      expect(rows.filter((r) => r.result.stats.lastMinuteHolds > 0).map(label)).toEqual([]);
      for (const r of rows) {
        expect(r.result.stats.longestLateWait).toBeLessThanOrEqual(LATE_WAIT_LIMIT);
      }
    });

    it('never speeds, and stays within the comfort limits', () => {
      for (const r of rows) {
        expect(r.result.stats.maxOverspeed).toBeLessThanOrEqual(1e-9);
        expect(r.result.stats.maxAccel).toBeLessThanOrEqual(MAX_ACCEL + 1e-9);
        expect(r.result.stats.maxDecel).toBeLessThanOrEqual(MAX_DECEL + 1e-9);
      }
    });
  });
}
