import { DEFAULT_CITY_CONFIG } from '../sim/city/config';
import { fullGrid, hKey, vKey, type CellRange, type LineType } from '../sim/city/layout';
import { planConfig, type CityPlan } from '../sim/city/plan';
import type { Vec2 } from '../sim/geometry';
import { createRng } from '../sim/rng';

/**
 * Turning a mouse position on the map into grid terms: which street or which cell
 * is under it. Pure functions, so they're easy to test.
 */

export interface GridLines {
  cols: number;
  rows: number;
  /** x of each vertical street line, west to east. */
  xs: number[];
  /** y of each horizontal street line, south to north. */
  ys: number[];
  verticalLines: LineType[];
  horizontalLines: LineType[];
}

/** The street line positions the city will use (same random stream as the city). */
export function gridLines(plan: CityPlan): GridLines {
  const layout = fullGrid(
    planConfig(plan, DEFAULT_CITY_CONFIG),
    createRng(plan.seed).fork('layout'),
  );
  const { xs, ys, verticalLines, horizontalLines } = layout;
  return { cols: plan.cols, rows: plan.rows, xs, ys, verticalLines, horizontalLines };
}

/** Index of the gap between sorted lines that contains v, or -1 outside. */
function gapIndex(lines: readonly number[], v: number): number {
  for (let k = 0; k < lines.length - 1; k++) {
    if (v >= (lines[k] as number) && v < (lines[k + 1] as number)) return k;
  }
  return -1;
}

/** The grid cell under a map point, or null outside the city. */
export function cellAt(grid: GridLines, p: Vec2): [number, number] | null {
  const c = gapIndex(grid.xs, p.x);
  const r = gapIndex(grid.ys, p.y);
  return c < 0 || r < 0 ? null : [c, r];
}

/**
 * The street segment nearest a map point, if it's within `reach` meters. Every grid
 * segment counts, present or removed, so you can click where a street was to put it back.
 */
export function streetAt(grid: GridLines, p: Vec2, reach: number): string | null {
  let best: string | null = null;
  let bestDistance = reach;
  const consider = (key: string, d: number): void => {
    if (d <= bestDistance) {
      best = key;
      bestDistance = d;
    }
  };
  // Horizontal segments: along a y line, between two x lines.
  grid.ys.forEach((y, j) => {
    const i = gapIndex(grid.xs, p.x);
    if (i >= 0) consider(hKey(i, j), Math.abs(p.y - y));
  });
  grid.xs.forEach((x, i) => {
    const j = gapIndex(grid.ys, p.y);
    if (j >= 0) consider(vKey(i, j), Math.abs(p.x - x));
  });
  return best;
}

/** The rectangle of cells between two cells (in any order). */
export function rangeBetween(a: [number, number], b: [number, number]): CellRange {
  return {
    c0: Math.min(a[0], b[0]),
    r0: Math.min(a[1], b[1]),
    c1: Math.max(a[0], b[0]),
    r1: Math.max(a[1], b[1]),
  };
}

/** Arterials are the wider, faster streets on every few grid lines. */
export function isArterial(grid: GridLines, key: string): boolean {
  const [kind, a, b] = key.split(':');
  const type = kind === 'h' ? grid.horizontalLines[Number(b)] : grid.verticalLines[Number(a)];
  return type === 'arterial';
}

/** Map-space endpoints of a segment key. */
export function streetEnds(grid: GridLines, key: string): [Vec2, Vec2] {
  const [kind, a, b] = key.split(':');
  const i = Number(a);
  const j = Number(b);
  const x = (k: number): number => grid.xs[k] as number;
  const y = (k: number): number => grid.ys[k] as number;
  return kind === 'h'
    ? [
        { x: x(i), y: y(j) },
        { x: x(i + 1), y: y(j) },
      ]
    : [
        { x: x(i), y: y(j) },
        { x: x(i), y: y(j + 1) },
      ];
}
