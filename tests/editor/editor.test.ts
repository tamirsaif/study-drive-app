import { describe, expect, it } from 'vitest';
import { blockAt, createEditor } from '../../src/editor/editorStore';
import { cellAt, gridLines, rangeBetween, streetAt, streetEnds } from '../../src/editor/grid';
import { generateCityFromPlan } from '../../src/sim/city/generateCity';
import { hKey, vKey } from '../../src/sim/city/layout';
import { blankPlan, joinCells, type CityPlan } from '../../src/sim/city/plan';
import {
  CITY_CHOICE_KEY,
  loadCityChoice,
  loadPlan,
  PLAN_KEY,
  saveCityChoice,
  savePlan,
} from '../../src/state/cityPlanStorage';

describe('editor grid', () => {
  const plan = blankPlan(10, 10, 5);
  const grid = gridLines(plan);

  it('uses the same street positions as the built city', () => {
    const city = generateCityFromPlan(plan);
    const first = city.blocks[0];
    expect(first?.bounds.minX).toBe(grid.xs[0]);
    expect(first?.bounds.maxY).toBe(grid.ys[1]);
  });

  it('finds the cell under a point, and nothing outside the city', () => {
    const mid = (a: number[], k: number): number => ((a[k] as number) + (a[k + 1] as number)) / 2;
    expect(cellAt(grid, { x: mid(grid.xs, 3), y: mid(grid.ys, 7) })).toEqual([3, 7]);
    expect(cellAt(grid, { x: (grid.xs[0] as number) - 5, y: 0 })).toBeNull();
  });

  it('finds the nearest street within reach', () => {
    const [a, b] = streetEnds(grid, hKey(2, 4));
    const middle = { x: (a.x + b.x) / 2, y: a.y + 3 };
    expect(streetAt(grid, middle, 10)).toBe(hKey(2, 4));
    expect(streetAt(grid, middle, 2)).toBeNull();
    const [c, d] = streetEnds(grid, vKey(6, 1));
    expect(streetAt(grid, { x: c.x - 4, y: (c.y + d.y) / 2 }, 10)).toBe(vKey(6, 1));
  });

  it('turns a drag into a rectangle either way round', () => {
    expect(rangeBetween([4, 1], [2, 3])).toEqual({ c0: 2, r0: 1, c1: 4, r1: 3 });
  });

  it('finds the whole block a cell belongs to', () => {
    const joined = joinCells(plan, { c0: 2, r0: 2, c1: 3, r1: 3 });
    expect(blockAt(joined, 3, 2)).toEqual({ c0: 2, r0: 2, c1: 3, r1: 3 });
    expect(blockAt(joined, 5, 5)).toEqual({ c0: 5, r0: 5, c1: 5, r1: 5 });
  });
});

describe('editor actions', () => {
  const setup = () => {
    const saved: CityPlan[] = [];
    const editor = createEditor(blankPlan(), (p) => saved.push(p));
    return { editor, saved, state: () => editor.store.getState() };
  };

  it('undoes and redoes edits, and saves after each one', () => {
    const { editor, saved, state } = setup();
    editor.clickStreet(hKey(3, 3));
    editor.setBrush('park');
    editor.paintBlockAt(5, 5);
    expect(state().plan.removed).toEqual([hKey(3, 3)]);
    expect(state().plan.paint['5:5']).toBe('park');

    editor.undo();
    expect(state().plan.paint['5:5']).toBeUndefined();
    editor.undo();
    expect(state().plan.removed).toEqual([]);
    editor.redo();
    expect(state().plan.removed).toEqual([hKey(3, 3)]);
    expect(saved.at(-1)).toBe(state().plan);
  });

  it('makes a whole paint drag one undo step, checked once at the end', () => {
    const { editor, state } = setup();
    editor.setBrush('downtown');
    editor.beginStroke();
    for (let c = 0; c < 5; c++) editor.paintBlockAt(c, 0);
    editor.endStroke();
    expect(Object.keys(state().plan.paint)).toHaveLength(5);
    expect(state().check.city).not.toBeNull();
    editor.undo();
    expect(state().plan.paint).toEqual({});
  });

  it('shows problems as soon as an edit breaks the city', () => {
    const { editor, state } = setup();
    editor.setBrush('stadium');
    editor.paintBlockAt(4, 4);
    expect(state().check.problems.map((p) => p.kind)).toEqual(['tooSmall']);
    expect(state().check.city).toBeNull();
    editor.joinRange({ c0: 4, r0: 4, c1: 5, r1: 5 });
    editor.paintBlockAt(4, 4);
    expect(state().check.problems).toEqual([]);
  });

  it('splits a joined block back into squares', () => {
    const { editor, state } = setup();
    editor.joinRange({ c0: 1, r0: 1, c1: 2, r1: 2 });
    expect(state().plan.removed).toHaveLength(4);
    editor.splitBlockAt(2, 2);
    expect(state().plan.removed).toHaveLength(0);
  });
});

describe('saved city', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      data,
    };
  };

  it('saves and loads a plan and the city choice', () => {
    const storage = memory();
    expect(loadPlan(storage)).toBeNull();
    expect(loadCityChoice(storage)).toBe('random');
    const plan = joinCells(blankPlan(), { c0: 1, r0: 1, c1: 2, r1: 1 });
    savePlan(storage, plan);
    saveCityChoice(storage, 'mine');
    expect(loadPlan(storage)).toEqual(plan);
    expect(loadCityChoice(storage)).toBe('mine');
    saveCityChoice(storage, 'bayside');
    expect(loadCityChoice(storage)).toBe('bayside');
  });

  it('ignores broken saved data', () => {
    const storage = memory();
    storage.data.set(PLAN_KEY, '{not json');
    storage.data.set(CITY_CHOICE_KEY, 'something');
    expect(loadPlan(storage)).toBeNull();
    expect(loadCityChoice(storage)).toBe('random');
  });
});
