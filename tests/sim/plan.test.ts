import { describe, expect, it } from 'vitest';
import { DEFAULT_CITY_CONFIG } from '../../src/sim/city/config';
import { generateCity, generateCityFromPlan } from '../../src/sim/city/generateCity';
import { hKey, vKey } from '../../src/sim/city/layout';
import {
  blankPlan,
  joinCells,
  MAX_GRID,
  MIN_GRID,
  paintCells,
  parsePlan,
  planFromCity,
  splitCells,
  toggleStreet,
  type CityPlan,
} from '../../src/sim/city/plan';
import { checkPlan } from '../../src/sim/city/planCheck';
import { roadGraphIsStronglyConnected } from '../../src/sim/roads/connectivity';
import { runTrip } from '../../src/sim/trip/headless';

const kinds = (plan: CityPlan): string[] => checkPlan(plan).problems.map((p) => p.kind);

describe('city plans', () => {
  it.each([1, 7919, 'maple-42'])(
    'rebuilds a random city exactly from its plan (seed %s)',
    (seed) => {
      const city = generateCity(seed);
      const rebuilt = generateCityFromPlan(planFromCity(city));
      expect({ ...rebuilt, seed: 0 }).toEqual({ ...city, seed: 0 });
    },
  );

  it('builds the identical city from the same plan', () => {
    const plan = paintCells(blankPlan(), { c0: 3, r0: 3, c1: 3, r1: 3 }, 'tower');
    expect(generateCityFromPlan(plan)).toEqual(generateCityFromPlan(plan));
  });

  it.each([MIN_GRID, 16, MAX_GRID])('accepts a plain %i × %i grid and drives it', (n) => {
    const { problems, city } = checkPlan(blankPlan(n, n));
    expect(problems).toEqual([]);
    expect(city?.blocks.length).toBe(n * n);
    expect(city && roadGraphIsStronglyConnected(city.graph)).toBe(true);
  });

  it('a random city’s plan passes the check', () => {
    expect(kinds(planFromCity(generateCity(3)))).toEqual([]);
  });

  it('finds a dead end and points at it', () => {
    // Leave only the street going east from grid point (5, 5).
    let plan = blankPlan();
    for (const key of [hKey(4, 5), vKey(5, 4), vKey(5, 5)]) plan = toggleStreet(plan, key);
    const dead = checkPlan(plan).problems.find((p) => p.kind === 'deadEnd');
    expect(dead?.points).toEqual([[5, 5]]);
  });

  it('finds an island of streets the car can never reach', () => {
    // Cut block (5, 5) off by removing the eight streets that lead away from its corners.
    let plan = blankPlan();
    for (const key of [
      hKey(4, 5),
      hKey(4, 6),
      hKey(6, 5),
      hKey(6, 6),
      vKey(5, 4),
      vKey(6, 4),
      vKey(5, 6),
      vKey(6, 6),
    ]) {
      plan = toggleStreet(plan, key);
    }
    const cut = checkPlan(plan).problems.find((p) => p.kind === 'cutOff');
    expect(cut?.streets.sort()).toEqual([hKey(5, 5), hKey(5, 6), vKey(5, 5), vKey(6, 5)].sort());
  });

  it('rejects blocks that are not rectangles', () => {
    // An L of three cells: (2,2)+(3,2) joined, and (2,2)+(2,3) joined.
    const plan = toggleStreet(toggleStreet(blankPlan(), vKey(3, 2)), hKey(2, 3));
    expect(kinds(plan)).toContain('oddBlock');
  });

  it('keeps the outer streets: the highway joins them', () => {
    const plan = blankPlan();
    expect(toggleStreet(plan, hKey(3, 0))).toBe(plan);
    expect(toggleStreet(plan, vKey(16, 3))).toBe(plan);
  });

  it('needs a big enough block for a stadium', () => {
    const one = { c0: 6, r0: 6, c1: 6, r1: 6 };
    expect(kinds(paintCells(blankPlan(), one, 'stadium'))).toEqual(['tooSmall']);

    const two = { c0: 6, r0: 6, c1: 7, r1: 7 };
    const plan = paintCells(joinCells(blankPlan(), two), two, 'stadium');
    const { problems, city } = checkPlan(plan);
    expect(problems).toEqual([]);
    expect(city?.landmarks.map((l) => l.kind)).toEqual(['stadium']);
    // Nothing else is built on a landmark's block.
    const block = city?.blocks.find((b) => b.use === 'landmark');
    expect(city?.buildings.some((b) => b.blockId === block?.id)).toBe(false);
  });

  it('places every kind of landmark, and keeps park trees out of the pond', () => {
    let plan = blankPlan();
    const big = { c0: 10, r0: 10, c1: 11, r1: 11 };
    plan = paintCells(joinCells(plan, big), big, 'stadium');
    plan = paintCells(plan, { c0: 2, r0: 2, c1: 2, r1: 2 }, 'plaza');
    plan = paintCells(plan, { c0: 4, r0: 2, c1: 4, r1: 2 }, 'tower');
    plan = paintCells(plan, { c0: 6, r0: 2, c1: 6, r1: 2 }, 'pond');
    plan = paintCells(plan, { c0: 8, r0: 2, c1: 8, r1: 2 }, 'wheel');
    const { problems, city } = checkPlan(plan);
    expect(problems).toEqual([]);
    expect(city?.landmarks.map((l) => l.kind).sort()).toEqual(
      ['plaza', 'pond', 'stadium', 'tower', 'wheel'].sort(),
    );
    const pond = city?.landmarks.find((l) => l.kind === 'pond');
    const pondBlock = city?.blocks.find((b) => b.id === pond?.blockId);
    const parkTrees = city?.props.trees.filter(
      (t) =>
        pondBlock &&
        t.pos.x > pondBlock.lot.minX &&
        t.pos.x < pondBlock.lot.maxX &&
        t.pos.y > pondBlock.lot.minY &&
        t.pos.y < pondBlock.lot.maxY,
    );
    expect(parkTrees?.length).toBeGreaterThan(0);
    for (const t of parkTrees ?? []) {
      const dx = (t.pos.x - (pond?.center.x ?? 0)) / ((pond?.size.x ?? 0) / 2);
      const dy = (t.pos.y - (pond?.center.y ?? 0)) / ((pond?.size.y ?? 0) / 2);
      expect(dx * dx + dy * dy).toBeGreaterThan(1);
    }
  });

  it('paints districts, parks and parking lots where you put them', () => {
    let plan = blankPlan();
    plan = paintCells(plan, { c0: 0, r0: 0, c1: 0, r1: 0 }, 'downtown');
    plan = paintCells(plan, { c0: 1, r0: 0, c1: 1, r1: 0 }, 'park');
    plan = paintCells(plan, { c0: 2, r0: 0, c1: 2, r1: 0 }, 'parkingLot');
    const city = checkPlan(plan).city;
    const at = (c: number) => city?.blocks.find((b) => b.cells.c0 === c && b.cells.r0 === 0);
    expect(at(0)?.district).toBe('downtown');
    expect(at(1)?.use).toBe('park');
    expect(at(2)?.use).toBe('parkingLot');
    expect(city?.parking.some((s) => s.kind === 'lot')).toBe(true);
  });

  it('joins and splits blocks', () => {
    const range = { c0: 2, r0: 2, c1: 3, r1: 3 };
    const joined = joinCells(blankPlan(), range);
    expect(joined.removed.length).toBe(4);
    expect(checkPlan(joined).city?.blocks.length).toBe(16 * 16 - 3);
    expect(splitCells(joined, range).removed).toEqual([]);
  });

  it('says when there is nowhere to park', () => {
    const config = { ...DEFAULT_CITY_CONFIG, curbParkingChance: 0 };
    expect(checkPlan(blankPlan(), config).problems.map((p) => p.kind)).toEqual(['noParking']);
  });

  it('survives a save and load, and refuses broken data', () => {
    const plan = paintCells(
      toggleStreet(blankPlan(), hKey(3, 3)),
      { c0: 1, r0: 1, c1: 1, r1: 1 },
      'pond',
    );
    expect(parsePlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan);

    expect(parsePlan(null)).toBeNull();
    expect(parsePlan('plan')).toBeNull();
    expect(parsePlan({ ...plan, version: 99 })).toBeNull();
    expect(parsePlan({ ...plan, cols: 400 })).toBeNull();

    // Bad parts are dropped, the rest is kept.
    const cleaned = parsePlan({
      ...plan,
      removed: [...plan.removed, hKey(3, 0), 'x:1:1', 7],
      paint: { ...plan.paint, '99:99': 'park', '2:2': 'volcano' },
    });
    expect(cleaned).toEqual(plan);
  });

  it('parks on time in a city built from a plan', () => {
    const big = { c0: 7, r0: 7, c1: 8, r1: 8 };
    let plan = paintCells(joinCells(blankPlan(), big), big, 'stadium');
    plan = paintCells(plan, { c0: 3, r0: 3, c1: 3, r1: 3 }, 'tower');
    const city = checkPlan(plan).city;
    expect(city).not.toBeNull();
    if (!city) return;
    for (const seed of [1, 2, 3]) {
      for (const minutes of [5, 25]) {
        const r = runTrip({ city, duration: minutes * 60, preference: 'normal', seed });
        expect(Math.abs(r.error)).toBeLessThanOrEqual(2);
      }
    }
  });
});
