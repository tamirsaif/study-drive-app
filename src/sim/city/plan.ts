import { normalizeSeed, type Rng } from '../rng';
import type { CityConfig } from './config';
import { DISTRICTS, type Block, type BlockPaint } from './districts';
import type { City } from './generateCity';
import { LANDMARK_KINDS } from './landmarks';
import {
  allSegments,
  cellsOf,
  fullGrid,
  hKey,
  innerSegments,
  vKey,
  type CellRange,
  type StreetLayout,
} from './layout';

/**
 * A city plan: a city designed in the map editor. It is the grid size, which street
 * segments were removed, and what was painted on each grid cell. Everything else
 * (exact street spacing, building shapes, the highway) still comes from the seed, so
 * the same plan always builds the same city.
 *
 * Plans are plain JSON so they can be saved in localStorage and checked on load.
 */

export const PLAN_VERSION = 1;
/** Grid size limits. Under 8 there may be no arterial for the highway to join. */
export const MIN_GRID = 8;
export const MAX_GRID = 20;

export interface CityPlan {
  version: typeof PLAN_VERSION;
  name: string;
  /** Seeds street spacing, buildings, the highway and parking. */
  seed: number;
  cols: number;
  rows: number;
  /** Street segments (see layout.ts segment keys) taken out of the full grid. */
  removed: string[];
  /** What each grid cell ("c:r") was painted with. Unpainted cells are automatic. */
  paint: Record<string, BlockPaint>;
}

export const BLOCK_PAINTS: readonly BlockPaint[] = [
  ...DISTRICTS,
  'park',
  'parkingLot',
  ...LANDMARK_KINDS,
];

export const cellKey = (c: number, r: number): string => `${c}:${r}`;

/** A plain grid: every street present, nothing painted. */
export function blankPlan(cols = 16, rows = 16, seed = 1): CityPlan {
  return { version: PLAN_VERSION, name: 'My city', seed, cols, rows, removed: [], paint: {} };
}

/**
 * A plan that rebuilds an existing city exactly: its merged blocks, districts, parks
 * and parking lots. The editor uses it for "start from a random city".
 */
export function planFromCity(city: City, name = 'My city'): CityPlan {
  const { cols, rows } = city.config;
  const removed = city.blocks.flatMap((b) => innerSegments(b.cells));
  const paint: Record<string, BlockPaint> = {};
  for (const block of city.blocks) {
    for (const [c, r] of cellsOf(block.cells)) paint[cellKey(c, r)] = paintFor(block);
  }
  return {
    version: PLAN_VERSION,
    name,
    seed: normalizeSeed(city.seed),
    cols,
    rows,
    removed,
    paint,
  };
}

function paintFor(block: Block): BlockPaint {
  if (block.use === 'landmark' && block.landmark) return block.landmark;
  if (block.use === 'park' || block.use === 'parkingLot') return block.use;
  return block.district;
}

/** The grid size and seed a plan builds with, on top of the usual city settings. */
export function planConfig(plan: CityPlan, config: CityConfig): CityConfig {
  return { ...config, cols: plan.cols, rows: plan.rows };
}

/** The four outer streets can't be removed: the highway ramps join them. */
export function isBoundary(key: string, cols: number, rows: number): boolean {
  const [kind, a, b] = key.split(':');
  return kind === 'h' ? b === '0' || Number(b) === rows : a === '0' || Number(a) === cols;
}

/** The street segments a plan keeps, in the same order a full grid lists them. */
export function planSegments(plan: CityPlan): Set<string> {
  const removed = new Set(plan.removed);
  return new Set(allSegments(plan.cols, plan.rows).filter((k) => !removed.has(k)));
}

/**
 * Groups grid cells into blocks: two neighbouring cells are in the same block when
 * the street between them was removed. Returned in reading order of their first cell.
 */
export function planRegions(
  plan: CityPlan,
  segments = planSegments(plan),
): Array<Array<[number, number]>> {
  const { cols, rows } = plan;
  const seen = new Uint8Array(cols * rows);
  const regions: Array<Array<[number, number]>> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (seen[r * cols + c]) continue;
      const region: Array<[number, number]> = [];
      const stack: Array<[number, number]> = [[c, r]];
      seen[r * cols + c] = 1;
      while (stack.length > 0) {
        const [x, y] = stack.pop() as [number, number];
        region.push([x, y]);
        // Neighbour cell, and the street that would separate us from it.
        const next: Array<[number, number, string]> = [
          [x + 1, y, vKey(x + 1, y)],
          [x - 1, y, vKey(x, y)],
          [x, y + 1, hKey(x, y + 1)],
          [x, y - 1, hKey(x, y)],
        ];
        for (const [nx, ny, street] of next) {
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          if (seen[ny * cols + nx] || segments.has(street)) continue;
          seen[ny * cols + nx] = 1;
          stack.push([nx, ny]);
        }
      }
      regions.push(region);
    }
  }
  return regions;
}

/** The smallest cell rectangle around a group of cells. */
export function boundingRange(cells: ReadonlyArray<[number, number]>): CellRange {
  const cs = cells.map(([c]) => c);
  const rs = cells.map(([, r]) => r);
  return { c0: Math.min(...cs), r0: Math.min(...rs), c1: Math.max(...cs), r1: Math.max(...rs) };
}

/**
 * A street layout from a plan. The plan must already pass checkPlan: every block a
 * clean rectangle. Line spacing uses the same random stream as a random city.
 */
export function layoutFromPlan(plan: CityPlan, config: CityConfig, rng: Rng): StreetLayout {
  const layout = fullGrid(planConfig(plan, config), rng);
  layout.segments = planSegments(plan);
  layout.blocks = planRegions(plan, layout.segments).map((cells) => {
    const range = boundingRange(cells);
    const area = (range.c1 - range.c0 + 1) * (range.r1 - range.r0 + 1);
    if (area !== cells.length) throw new Error('City plan has a block that is not a rectangle');
    return range;
  });
  layout.blocks.sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0);
  return layout;
}

/** A block's paint: the first painted cell in reading order, if any. */
export function paintOf(plan: CityPlan, range: CellRange): BlockPaint | undefined {
  for (const [c, r] of cellsOf(range)) {
    const paint = plan.paint[cellKey(c, r)];
    if (paint) return paint;
  }
  return undefined;
}

// ----- Edits. Each returns a new plan, so the editor can keep an undo history. -----

/** Adds or removes one street. Outer streets stay. */
export function toggleStreet(plan: CityPlan, key: string): CityPlan {
  if (isBoundary(key, plan.cols, plan.rows)) return plan;
  const removed = plan.removed.includes(key)
    ? plan.removed.filter((k) => k !== key)
    : [...plan.removed, key];
  return { ...plan, removed };
}

/** Joins a rectangle of cells into one block by removing every street inside it. */
export function joinCells(plan: CityPlan, range: CellRange): CityPlan {
  const inner = innerSegments(range).filter((k) => !plan.removed.includes(k));
  return inner.length === 0 ? plan : { ...plan, removed: [...plan.removed, ...inner] };
}

/** Splits a rectangle of cells back into single blocks by putting its streets back. */
export function splitCells(plan: CityPlan, range: CellRange): CityPlan {
  const inner = new Set(innerSegments(range));
  const removed = plan.removed.filter((k) => !inner.has(k));
  return removed.length === plan.removed.length ? plan : { ...plan, removed };
}

/** Paints every cell of a block. `null` clears it back to automatic. */
export function paintCells(plan: CityPlan, range: CellRange, paint: BlockPaint | null): CityPlan {
  const next = { ...plan.paint };
  for (const [c, r] of cellsOf(range)) {
    if (paint) next[cellKey(c, r)] = paint;
    else delete next[cellKey(c, r)];
  }
  return { ...plan, paint: next };
}

// ----- Loading. Saved data can be anything, so check every field. -----

/** A plan read back from storage, or null if it isn't a valid plan. */
export function parsePlan(value: unknown): CityPlan | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.version !== PLAN_VERSION) return null;
  const size = (n: unknown): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n >= MIN_GRID && n <= MAX_GRID;
  if (!size(v.cols) || !size(v.rows)) return null;
  if (typeof v.seed !== 'number' || !Number.isInteger(v.seed)) return null;
  const cols = v.cols;
  const rows = v.rows;

  const valid = new Set(allSegments(cols, rows));
  if (!Array.isArray(v.removed)) return null;
  const removed = [
    ...new Set(
      v.removed.filter(
        (k): k is string => typeof k === 'string' && valid.has(k) && !isBoundary(k, cols, rows),
      ),
    ),
  ];

  if (typeof v.paint !== 'object' || v.paint === null) return null;
  const paint: Record<string, BlockPaint> = {};
  for (const [key, p] of Object.entries(v.paint as Record<string, unknown>)) {
    const [c, r] = key.split(':').map(Number);
    const inGrid = c !== undefined && r !== undefined && c >= 0 && r >= 0 && c < cols && r < rows;
    if (inGrid && key === cellKey(c, r) && (BLOCK_PAINTS as readonly unknown[]).includes(p)) {
      paint[key] = p as BlockPaint;
    }
  }
  const name = typeof v.name === 'string' && v.name.trim() ? v.name.slice(0, 60) : 'My city';
  return { version: PLAN_VERSION, name, seed: v.seed >>> 0, cols, rows, removed, paint };
}
