import { createStore } from 'zustand/vanilla';
import type { BlockPaint } from '../sim/city/districts';
import type { CellRange } from '../sim/city/layout';
import {
  boundingRange,
  joinCells,
  paintCells,
  planRegions,
  splitCells,
  toggleStreet,
  type CityPlan,
} from '../sim/city/plan';
import { checkPlan, type PlanCheck } from '../sim/city/planCheck';

/**
 * The map editor's state: the plan being edited, the chosen tool, and undo/redo.
 * The canvas and the React panels both read and change it only through here.
 */

export type Tool = 'roads' | 'blocks' | 'paint';
/** What the paint tool puts down; 'auto' clears a block back to automatic. */
export type Brush = BlockPaint | 'auto';

export interface EditorState {
  plan: CityPlan;
  tool: Tool;
  brush: Brush;
  /** The latest check of the plan, with the built city when it has no problems. */
  check: PlanCheck;
  /** Older plans for undo, newest last; and undone plans for redo. */
  past: CityPlan[];
  future: CityPlan[];
}

const HISTORY_LIMIT = 100;

export interface Editor {
  store: ReturnType<typeof createEditorStore>;
  /** Replaces the plan as one undo step (`record: false` for in-between drag steps). */
  setPlan(plan: CityPlan, record?: boolean): void;
  /** Starts a drag: the plan now is what one undo goes back to. */
  beginStroke(): void;
  /** Ends a drag and checks the result once. */
  endStroke(): void;
  undo(): void;
  redo(): void;
  setTool(tool: Tool): void;
  setBrush(brush: Brush): void;
  /** Tool actions, in grid terms. */
  clickStreet(key: string): void;
  joinRange(range: CellRange): void;
  splitBlockAt(c: number, r: number): void;
  paintBlockAt(c: number, r: number): void;
}

function createEditorStore(plan: CityPlan) {
  return createStore<EditorState>()(() => ({
    plan,
    tool: 'roads',
    brush: 'downtown',
    check: checkPlan(plan),
    past: [],
    future: [],
  }));
}

/** The block (as a cell rectangle) that contains grid cell (c, r). */
export function blockAt(plan: CityPlan, c: number, r: number): CellRange | null {
  const region = planRegions(plan).find((cells) => cells.some(([x, y]) => x === c && y === r));
  return region ? boundingRange(region) : null;
}

export function createEditor(initial: CityPlan, onChange: (plan: CityPlan) => void): Editor {
  const store = createEditorStore(initial);
  // Set while a drag is in progress: checks wait until the drag ends.
  let strokeStart: CityPlan | null = null;

  const commit = (plan: CityPlan, past: CityPlan[]): void => {
    store.setState({
      plan,
      past: past.slice(-HISTORY_LIMIT),
      future: [],
      check: strokeStart ? store.getState().check : checkPlan(plan),
    });
    onChange(plan);
  };

  const editor: Editor = {
    store,
    setPlan(plan, record = true) {
      const s = store.getState();
      if (plan === s.plan) return;
      if (strokeStart || !record) {
        store.setState({ plan });
        onChange(plan);
        return;
      }
      commit(plan, [...s.past, s.plan]);
    },
    beginStroke() {
      strokeStart = store.getState().plan;
    },
    endStroke() {
      const start = strokeStart;
      strokeStart = null;
      const s = store.getState();
      if (!start || start === s.plan) return;
      commit(s.plan, [...s.past, start]);
    },
    undo() {
      const s = store.getState();
      const previous = s.past[s.past.length - 1];
      if (!previous) return;
      store.setState({
        plan: previous,
        past: s.past.slice(0, -1),
        future: [s.plan, ...s.future],
        check: checkPlan(previous),
      });
      onChange(previous);
    },
    redo() {
      const s = store.getState();
      const [next, ...rest] = s.future;
      if (!next) return;
      store.setState({
        plan: next,
        past: [...s.past, s.plan],
        future: rest,
        check: checkPlan(next),
      });
      onChange(next);
    },
    setTool: (tool) => store.setState({ tool }),
    setBrush: (brush) => store.setState({ brush, tool: 'paint' }),
    clickStreet(key) {
      editor.setPlan(toggleStreet(store.getState().plan, key));
    },
    joinRange(range) {
      editor.setPlan(joinCells(store.getState().plan, range));
    },
    splitBlockAt(c, r) {
      const plan = store.getState().plan;
      const block = blockAt(plan, c, r);
      if (block) editor.setPlan(splitCells(plan, block));
    },
    paintBlockAt(c, r) {
      const { plan, brush } = store.getState();
      const block = blockAt(plan, c, r);
      if (block) editor.setPlan(paintCells(plan, block, brush === 'auto' ? null : brush));
    },
  };
  return editor;
}
