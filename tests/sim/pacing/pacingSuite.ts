import { describe, expect, it } from 'vitest';
import { MAX_ACCEL, MAX_DECEL } from '../../../src/sim/pacing/controller';
import { ROUTE_PREFERENCES } from '../../../src/sim/routing/randomWalk';
import { GRID_SEEDS, runGrid } from './pacingGrid';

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
