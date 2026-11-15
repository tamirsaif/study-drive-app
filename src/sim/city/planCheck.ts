import { roadGraphIsStronglyConnected } from '../roads/connectivity';
import { DEFAULT_CITY_CONFIG, type CityConfig } from './config';
import { generateCityFromPlan, type City } from './generateCity';
import { LANDMARK_INFO, LANDMARK_KINDS, type LandmarkKind } from './landmarks';
import { directedStreets, fullGrid, innerSegments, segmentsAt } from './layout';
import {
  boundingRange,
  paintOf,
  planConfig,
  planRegions,
  planSegments,
  type CityPlan,
} from './plan';
import { occupiedSpots } from './props';
import { createRng } from '../rng';

/**
 * Checks a map-editor plan before anyone drives it. The car must never get stuck and
 * the trip must always find somewhere to park, so a plan with any problem can't be
 * driven. Each problem says which streets, points or cells to highlight in the editor.
 */

export type ProblemKind = 'deadEnd' | 'cutOff' | 'oddBlock' | 'tooSmall' | 'noParking';

export interface PlanProblem {
  kind: ProblemKind;
  /** Plain words for the editor's list. */
  message: string;
  /** Street segment keys to highlight. */
  streets: string[];
  /** Grid points (i, j) to highlight. */
  points: Array<[number, number]>;
  /** Grid cells (c, r) to highlight. */
  cells: Array<[number, number]>;
}

export interface PlanCheck {
  problems: PlanProblem[];
  /** The built city when the plan has no problems, otherwise null. */
  city: City | null;
}

/** A trip needs a few free curb spots to choose from near the end. */
export const MIN_FREE_CURB_SPOTS = 12;

export function checkPlan(plan: CityPlan, config: CityConfig = DEFAULT_CITY_CONFIG): PlanCheck {
  const problems = [...streetProblems(plan, config), ...blockProblems(plan)];
  if (problems.length > 0) return { problems, city: null };

  const city = generateCityFromPlan(plan, config);
  // The street check above should already guarantee this; this is the final word.
  if (!roadGraphIsStronglyConnected(city.graph)) {
    problems.push(problem('cutOff', 'Some roads can’t be reached from the rest of the city.'));
  }
  const taken = occupiedSpots(city.props);
  const free = city.parking.filter((p) => p.kind === 'curb' && !taken.has(p.id)).length;
  if (free < MIN_FREE_CURB_SPOTS) {
    problems.push(
      problem(
        'noParking',
        `Only ${free} free parking spots by the curb; the car needs at least ${MIN_FREE_CURB_SPOTS}. Add more small side streets.`,
      ),
    );
  }
  return problems.length > 0 ? { problems, city: null } : { problems, city };
}

function problem(kind: ProblemKind, message: string): PlanProblem {
  return { kind, message, streets: [], points: [], cells: [] };
}

/** Dead ends, and streets you can't drive to and back from without a U-turn. */
function streetProblems(plan: CityPlan, config: CityConfig): PlanProblem[] {
  const layout = fullGrid(planConfig(plan, config), createRng(0));
  layout.segments = planSegments(plan);
  const problems: PlanProblem[] = [];

  const deadEnds: Array<[number, number]> = [];
  for (let j = 0; j <= plan.rows; j++) {
    for (let i = 0; i <= plan.cols; i++) {
      if (segmentsAt(layout, i, j).length === 1) deadEnds.push([i, j]);
    }
  }
  if (deadEnds.length > 0) {
    const p = problem(
      'deadEnd',
      deadEnds.length === 1
        ? 'A street stops in a dead end. Connect it to another street or remove it.'
        : `${deadEnds.length} streets stop in dead ends. Connect them or remove them.`,
    );
    p.points = deadEnds;
    problems.push(p);
  }

  const cutOff = unreachableStreets(layout);
  if (cutOff.length > 0) {
    const p = problem(
      'cutOff',
      'Some streets are cut off: the car could drive in but never back out without a U-turn.',
    );
    p.streets = cutOff;
    problems.push(p);
  }
  return problems;
}

/**
 * Streets the car can't both reach and leave. The outer streets always exist, so
 * "the main network" is whatever connects both ways with the first outer street.
 */
function unreachableStreets(layout: ReturnType<typeof fullGrid>): string[] {
  const { keys, count, successors } = directedStreets(layout);
  if (count === 0) return [];
  const reverse: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < count; i++) for (const j of successors(i)) reverse[j]?.push(i);
  const forward = reach(count, 0, successors);
  const backward = reach(count, 0, (i) => reverse[i] ?? []);
  const inMain = (item: number): boolean => forward[item] === 1 && backward[item] === 1;
  return keys.filter((_, n) => !inMain(2 * n) || !inMain(2 * n + 1));
}

function reach(
  count: number,
  start: number,
  next: (item: number) => readonly number[],
): Uint8Array {
  const seen = new Uint8Array(count);
  const stack = [start];
  seen[start] = 1;
  while (stack.length > 0) {
    const item = stack.pop() as number;
    for (const j of next(item)) {
      if (!seen[j]) {
        seen[j] = 1;
        stack.push(j);
      }
    }
  }
  return seen;
}

/** Blocks must be clean rectangles, and landmarks must fit on their block. */
function blockProblems(plan: CityPlan): PlanProblem[] {
  const segments = planSegments(plan);
  const odd: Array<[number, number]> = [];
  const tooSmall = new Map<LandmarkKind, Array<[number, number]>>();

  for (const cells of planRegions(plan, segments)) {
    const range = boundingRange(cells);
    const w = range.c1 - range.c0 + 1;
    const h = range.r1 - range.r0 + 1;
    // An L-shaped block, or a street poking into the middle of a block.
    const stray = innerSegments(range).some((k) => segments.has(k));
    if (w * h !== cells.length || stray) {
      odd.push(...cells);
      continue;
    }
    const paint = paintOf(plan, range);
    if (paint && (LANDMARK_KINDS as readonly string[]).includes(paint)) {
      const kind = paint as LandmarkKind;
      const [a, b] = LANDMARK_INFO[kind].minCells;
      const fits = (w >= a && h >= b) || (w >= b && h >= a);
      if (!fits) tooSmall.set(kind, [...(tooSmall.get(kind) ?? []), ...cells]);
    }
  }

  const problems: PlanProblem[] = [];
  if (odd.length > 0) {
    const p = problem(
      'oddBlock',
      'Some blocks aren’t rectangles. Every block between streets has to be a rectangle.',
    );
    p.cells = odd;
    problems.push(p);
  }
  for (const [kind, cells] of tooSmall) {
    const [a, b] = LANDMARK_INFO[kind].minCells;
    const p = problem(
      'tooSmall',
      `The ${LANDMARK_INFO[kind].label.toLowerCase()} needs a block at least ${a} × ${b} squares. Join some blocks first.`,
    );
    p.cells = cells;
    problems.push(p);
  }
  return problems;
}
