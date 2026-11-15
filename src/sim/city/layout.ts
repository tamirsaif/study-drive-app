import type { Rng } from '../rng';
import { isStronglyConnected } from '../roads/connectivity';
import type { CityConfig } from './config';

/**
 * The street layout: a grid of road lines with some segments removed.
 * Removing the segment between two blocks merges them, so "removed segments" and
 * "merged blocks" are one step. This stage only knows about the city's shape;
 * lanes, curves and the highway come later in the road graph.
 */

export type LineType = 'local' | 'arterial';

/** Inclusive range of grid cells covered by one block. */
export interface CellRange {
  c0: number;
  r0: number;
  c1: number;
  r1: number;
}

export interface StreetLayout {
  cols: number;
  rows: number;
  /** x of each vertical road line (cols + 1 values), centred on 0. */
  xs: number[];
  /** y of each horizontal road line (rows + 1 values), centred on 0. */
  ys: number[];
  verticalLines: LineType[];
  horizontalLines: LineType[];
  /** Keys of the street segments that still exist (see segmentKey). */
  segments: Set<string>;
  blocks: CellRange[];
}

/**
 * Segment keys. A horizontal segment h:i:j runs from lattice point (i, j) to (i+1, j);
 * a vertical segment v:i:j runs from (i, j) to (i, j+1).
 */
export const hKey = (i: number, j: number): string => `h:${i}:${j}`;
export const vKey = (i: number, j: number): string => `v:${i}:${j}`;

export const nodeKey = (i: number, j: number): string => `${i}:${j}`;

/** The (up to four) segments touching lattice point (i, j). */
export function segmentsAt(layout: StreetLayout, i: number, j: number): string[] {
  return [hKey(i - 1, j), hKey(i, j), vKey(i, j - 1), vKey(i, j)].filter((k) =>
    layout.segments.has(k),
  );
}

/** The two lattice points at the ends of a segment. */
export function segmentEnds(key: string): [[number, number], [number, number]] {
  const [kind, a, b] = key.split(':');
  const i = Number(a);
  const j = Number(b);
  return kind === 'h'
    ? [
        [i, j],
        [i + 1, j],
      ]
    : [
        [i, j],
        [i, j + 1],
      ];
}

export function lineTypeOf(layout: StreetLayout, key: string): LineType {
  const [kind, a, b] = key.split(':');
  const type = kind === 'h' ? layout.horizontalLines[Number(b)] : layout.verticalLines[Number(a)];
  if (!type) throw new Error(`Unknown segment ${key}`);
  return type;
}

export function buildLayout(config: CityConfig, rng: Rng): StreetLayout {
  const layout = fullGrid(config, rng);
  const merged = mergeBlocks(layout, config, rng.fork('merges'));
  layout.blocks = collectBlocks(layout, merged);
  return layout;
}

/**
 * Every street of the grid present and no blocks yet. Line positions and road types
 * come from here for both random cities and map-editor plans, so a plan made from a
 * random city keeps its exact street spacing.
 */
export function fullGrid(config: CityConfig, rng: Rng): StreetLayout {
  const { cols, rows } = config;
  const xs = lineCoordinates(cols, config, rng.fork('columns'));
  const ys = lineCoordinates(rows, config, rng.fork('rows'));
  // Arterials on every Nth interior line; the outer ring of streets stays local.
  const lineType = (index: number, count: number): LineType =>
    index > 0 && index < count && index % config.arterialEvery === 0 ? 'arterial' : 'local';
  return {
    cols,
    rows,
    xs,
    ys,
    verticalLines: Array.from({ length: cols + 1 }, (_, i) => lineType(i, cols)),
    horizontalLines: Array.from({ length: rows + 1 }, (_, j) => lineType(j, rows)),
    segments: new Set(allSegments(cols, rows)),
    blocks: [],
  };
}

/** Keys of every street segment in a full cols × rows grid. */
export function allSegments(cols: number, rows: number): string[] {
  const keys: string[] = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i < cols; i++) keys.push(hKey(i, j));
  for (let i = 0; i <= cols; i++) for (let j = 0; j < rows; j++) keys.push(vKey(i, j));
  return keys;
}

/** Positions of the grid lines: random block widths, then shifted so the city is centred. */
function lineCoordinates(count: number, config: CityConfig, rng: Rng): number[] {
  const coords = [0];
  for (let k = 0; k < count; k++) {
    const last = coords[coords.length - 1] as number;
    coords.push(last + rng.range(config.minBlockSize, config.maxBlockSize));
  }
  const mid = (coords[coords.length - 1] as number) / 2;
  return coords.map((c) => c - mid);
}

const SHAPES: ReadonlyArray<[number, number]> = [
  [2, 1],
  [1, 2],
  [2, 1],
  [1, 2],
  [2, 2],
];

/**
 * Tries to merge random groups of blocks (2×1, 1×2 or 2×2) by removing the streets
 * between them. A merge is kept only if it leaves no dead end and the whole street
 * network still connects without U-turns. Merged blocks stay rectangles so later
 * phases can fill them with buildings, parks or parking lots.
 */
function mergeBlocks(layout: StreetLayout, config: CityConfig, rng: Rng): CellRange[] {
  const { cols, rows } = layout;
  const taken = new Set<string>();
  const merged: CellRange[] = [];
  const target = Math.round(cols * rows * config.mergeShare);

  const cells: Array<[number, number]> = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push([c, r]);

  for (const [c0, r0] of rng.shuffle(cells)) {
    if (merged.length >= target) break;
    const [w, h] = rng.pick(SHAPES);
    const range: CellRange = { c0, r0, c1: c0 + w - 1, r1: r0 + h - 1 };
    if (range.c1 >= cols || range.r1 >= rows) continue;
    if (cellsOf(range).some(([c, r]) => taken.has(`${c}:${r}`))) continue;

    const inner = innerSegments(range);
    if (inner.some((k) => lineTypeOf(layout, k) === 'arterial')) continue;

    for (const k of inner) layout.segments.delete(k);
    if (hasDeadEnd(layout, inner) || !streetsConnected(layout)) {
      for (const k of inner) layout.segments.add(k);
      continue;
    }
    for (const [c, r] of cellsOf(range)) taken.add(`${c}:${r}`);
    merged.push(range);
  }
  return merged;
}

export function cellsOf(range: CellRange): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let r = range.r0; r <= range.r1; r++)
    for (let c = range.c0; c <= range.c1; c++) out.push([c, r]);
  return out;
}

/** Street segments strictly inside a group of cells (the ones a merge removes). */
export function innerSegments(range: CellRange): string[] {
  const out: string[] = [];
  for (let i = range.c0 + 1; i <= range.c1; i++)
    for (let j = range.r0; j <= range.r1; j++) out.push(vKey(i, j));
  for (let j = range.r0 + 1; j <= range.r1; j++)
    for (let i = range.c0; i <= range.c1; i++) out.push(hKey(i, j));
  return out;
}

/** A lattice point left with exactly one street would be a dead end. */
function hasDeadEnd(layout: StreetLayout, removed: string[]): boolean {
  for (const key of removed) {
    for (const [i, j] of segmentEnds(key)) {
      if (segmentsAt(layout, i, j).length === 1) return true;
    }
  }
  return false;
}

/**
 * Street-level version of the "fully connected without U-turns" check.
 * Each segment becomes two directed items; from the end of one you may take any
 * other segment at that point except going straight back.
 */
function streetsConnected(layout: StreetLayout): boolean {
  const { count, successors } = directedStreets(layout);
  return isStronglyConnected(count, successors);
}

/**
 * The streets as directed items for connectivity checks: item 2n drives segment
 * keys[n] from its first end to its second, item 2n+1 drives it back. From the end of
 * an item you may continue onto any other segment there, but never straight back.
 */
export function directedStreets(layout: StreetLayout): {
  keys: string[];
  count: number;
  successors: (item: number) => number[];
} {
  const keys = [...layout.segments];
  const index = new Map(keys.map((k, n) => [k, n]));
  // Directed item 2n goes from end A to end B of segment n; 2n+1 goes back.
  const successors = (item: number): number[] => {
    const n = item >> 1;
    const key = keys[n] as string;
    const ends = segmentEnds(key);
    const [i, j] = ends[item & 1 ? 0 : 1];
    const out: number[] = [];
    for (const other of segmentsAt(layout, i, j)) {
      if (other === key) continue;
      const m = index.get(other) as number;
      const [start] = segmentEnds(other);
      out.push(start[0] === i && start[1] === j ? 2 * m : 2 * m + 1);
    }
    return out;
  };
  return { keys, count: keys.length * 2, successors };
}

/** Every merged group plus every untouched single cell, in a stable order. */
export function collectBlocks(layout: StreetLayout, merged: CellRange[]): CellRange[] {
  const covered = new Set<string>();
  for (const range of merged) for (const [c, r] of cellsOf(range)) covered.add(`${c}:${r}`);
  const blocks = [...merged];
  for (let r = 0; r < layout.rows; r++)
    for (let c = 0; c < layout.cols; c++)
      if (!covered.has(`${c}:${r}`)) blocks.push({ c0: c, r0: r, c1: c, r1: r });
  return blocks.sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0);
}
