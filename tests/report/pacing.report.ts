import { expect, it } from 'vitest';
import { ROUTE_PREFERENCES } from '../../src/sim/routing/randomWalk';
import { runGrid, type GridRow } from '../sim/pacing/pacingGrid';

const DURATIONS = [5, 25, 60, 180];

const percentile = (values: number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? NaN;
};

function summarise(label: string, rows: GridRow[]): string[] {
  const errors = rows.map((r) => r.result.error);
  const abs = errors.map(Math.abs);
  const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
  return [
    label,
    String(rows.length),
    Math.max(...abs).toFixed(2),
    mean(errors).toFixed(2),
    percentile(abs, 0.95).toFixed(2),
    mean(rows.map((r) => r.result.stats.replans)).toFixed(2),
    mean(rows.map((r) => r.result.stats.delaysServed)).toFixed(1),
    (mean(rows.map((r) => r.result.distance)) / 1000).toFixed(1),
    Math.max(...rows.map((r) => r.result.stats.maxDecel)).toFixed(2),
  ];
}

it('prints the pacing report', () => {
  const header = [
    'trips',
    'n',
    'worst |err| s',
    'mean err s',
    'p95 |err| s',
    'replans/trip',
    'delays/trip',
    'km/trip',
    'max brake m/s²',
  ];
  const table: string[][] = [header];
  const all: GridRow[] = [];
  const started = performance.now();
  for (const minutes of DURATIONS) {
    const rows = runGrid(minutes);
    all.push(...rows);
    for (const preference of ROUTE_PREFERENCES) {
      table.push(
        summarise(
          `${minutes} min ${preference}`,
          rows.filter((r) => r.preference === preference),
        ),
      );
    }
  }
  table.push(summarise('ALL', all));
  const widths = header.map((_, c) => Math.max(...table.map((row) => (row[c] ?? '').length)));
  const lines = table.map((row) => row.map((cell, c) => cell.padStart(widths[c] ?? 0)).join('  '));
  const failed = all.filter((r) => !(Math.abs(r.result.error) <= 2)).length;
  console.log(
    [
      '',
      'Pacing report: every trip should park within ±2 s of the timer.',
      `Simulated ${(all.reduce((t, r) => t + r.minutes, 0) / 60).toFixed(0)} hours of driving in ${((performance.now() - started) / 1000).toFixed(1)} s.`,
      '',
      ...lines,
      '',
      failed === 0
        ? `All ${all.length} trips parked on time.`
        : `${failed} trips missed the ±2 s window.`,
      '',
    ].join('\n'),
  );
  expect(failed, 'trips outside the ±2 s parking window').toBe(0);
});
