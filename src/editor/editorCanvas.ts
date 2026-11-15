import type { City } from '../sim/city/generateCity';
import { cellsOf, type CellRange } from '../sim/city/layout';
import {
  boundingRange,
  isBoundary,
  paintOf,
  planRegions,
  planSegments,
  type CityPlan,
} from '../sim/city/plan';
import type { Vec2 } from '../sim/geometry';
import { blockAt, type Editor, type EditorState } from './editorStore';
import {
  cellAt,
  gridLines,
  isArterial,
  rangeBetween,
  streetAt,
  streetEnds,
  type GridLines,
} from './grid';
import { DISTRICT_COLORS, LANDMARK_ICONS, isLandmark, paintColor } from './paints';

/**
 * The map editor's drawing surface: a flat top-down map of the plan you can click on.
 * Plain Canvas 2D. It never changes the plan itself; every click becomes an Editor
 * action, and it redraws whenever the editor's state changes.
 *
 * Mouse: left button uses the current tool. Right-drag (or two-finger scroll) moves
 * the map; pinch or Ctrl + scroll zooms.
 */

const GROUND = '#e4e8dc';
const AUTO_BLOCK = '#dcdcd4';
const STREET = '#5b5f69';
const ARTERIAL = '#454953';
const REMOVED = 'rgba(80, 85, 95, 0.35)';
const HIGHWAY = '#3b3f49';
const HOVER = '#2f6fed';
const PROBLEM = '#e5484d';
/** Clicks this close to a street (in screen pixels) pick the street. */
const STREET_REACH_PX = 14;

interface Camera {
  x: number;
  y: number;
  /** Pixels per meter. */
  zoom: number;
}

export interface EditorCanvas {
  /** Fits the whole city on screen. */
  fit(): void;
  dispose(): void;
}

export function mountEditorCanvas(container: HTMLElement, editor: Editor): EditorCanvas {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';
  container.replaceChildren(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available');

  let grid = gridLines(editor.store.getState().plan);
  let camera: Camera = { x: 0, y: 0, zoom: 1 };
  let hover: Vec2 | null = null;
  // A drag with the blocks tool: the cell it started on.
  let joinFrom: [number, number] | null = null;
  // The last block painted in a paint drag, so each block is painted once.
  let lastPainted: string | null = null;
  let pan: { x: number; y: number } | null = null;
  let frame = 0;
  // The last city that built, kept on screen while the plan has a problem, so the map
  // doesn't lose its highway and buildings every time something turns red.
  let shownCity = editor.store.getState().check.city;

  const toMap = (sx: number, sy: number): Vec2 => ({
    x: camera.x + (sx - canvas.clientWidth / 2) / camera.zoom,
    y: camera.y - (sy - canvas.clientHeight / 2) / camera.zoom,
  });
  const eventPoint = (e: MouseEvent): Vec2 => {
    const r = canvas.getBoundingClientRect();
    return toMap(e.clientX - r.left, e.clientY - r.top);
  };

  function fit(): void {
    const w = canvas.clientWidth || 800;
    const h = canvas.clientHeight || 600;
    // Leave room round the city for the highway ring.
    const pad = 200;
    const width = (grid.xs[grid.cols] as number) - (grid.xs[0] as number) + 2 * pad;
    const height = (grid.ys[grid.rows] as number) - (grid.ys[0] as number) + 2 * pad;
    camera = { x: 0, y: 0, zoom: Math.min(w / width, h / height) };
    requestDraw();
  }

  function requestDraw(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const state = editor.store.getState();
      shownCity = state.check.city ?? shownCity;
      draw(ctx as CanvasRenderingContext2D, canvas, state, shownCity, grid, camera, {
        hover,
        joinFrom,
      });
    });
  }

  const unsubscribe = editor.store.subscribe((state, prev) => {
    // A new grid size or seed moves the street lines.
    if (
      state.plan.cols !== prev.plan.cols ||
      state.plan.rows !== prev.plan.rows ||
      state.plan.seed !== prev.plan.seed
    ) {
      grid = gridLines(state.plan);
      shownCity = null;
      fit();
    }
    requestDraw();
  });

  const paintAt = (p: Vec2): void => {
    const cell = cellAt(grid, p);
    if (!cell) return;
    const block = blockAt(editor.store.getState().plan, cell[0], cell[1]);
    const id = block ? `${block.c0}:${block.r0}` : null;
    if (id === lastPainted) return;
    lastPainted = id;
    editor.paintBlockAt(cell[0], cell[1]);
  };

  const onDown = (e: PointerEvent): void => {
    canvas.setPointerCapture(e.pointerId);
    if (e.button !== 0) {
      pan = { x: e.clientX, y: e.clientY };
      return;
    }
    const p = eventPoint(e);
    const { tool, plan } = editor.store.getState();
    if (tool === 'roads') {
      const key = streetAt(grid, p, STREET_REACH_PX / camera.zoom);
      if (key && !isBoundary(key, plan.cols, plan.rows)) editor.clickStreet(key);
    } else if (tool === 'blocks') {
      joinFrom = cellAt(grid, p);
    } else {
      editor.beginStroke();
      lastPainted = null;
      paintAt(p);
    }
    requestDraw();
  };

  const onMove = (e: PointerEvent): void => {
    if (pan) {
      camera.x -= (e.clientX - pan.x) / camera.zoom;
      camera.y += (e.clientY - pan.y) / camera.zoom;
      pan = { x: e.clientX, y: e.clientY };
    }
    hover = eventPoint(e);
    if (e.buttons & 1 && editor.store.getState().tool === 'paint') paintAt(hover);
    updateCursor();
    requestDraw();
  };

  const onUp = (e: PointerEvent): void => {
    if (pan) {
      pan = null;
      return;
    }
    const { tool } = editor.store.getState();
    if (tool === 'blocks' && joinFrom) {
      const to = cellAt(grid, eventPoint(e));
      if (to && (to[0] !== joinFrom[0] || to[1] !== joinFrom[1])) {
        editor.joinRange(rangeBetween(joinFrom, to));
      } else if (to) {
        // A click on a joined block splits it back into squares.
        editor.splitBlockAt(to[0], to[1]);
      }
      joinFrom = null;
    }
    if (tool === 'paint') editor.endStroke();
    requestDraw();
  };

  const onLeave = (): void => {
    hover = null;
    requestDraw();
  };

  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      // Pinch on a trackpad, or Ctrl + wheel: zoom around the cursor.
      const before = eventPoint(e);
      const factor = Math.exp(-e.deltaY * 0.01);
      camera.zoom = Math.min(8, Math.max(0.1, camera.zoom * factor));
      const after = eventPoint(e);
      camera.x += before.x - after.x;
      camera.y += before.y - after.y;
    } else {
      camera.x += e.deltaX / camera.zoom;
      camera.y -= e.deltaY / camera.zoom;
    }
    requestDraw();
  };

  function updateCursor(): void {
    const { tool, plan } = editor.store.getState();
    let cursor = 'crosshair';
    if (pan) cursor = 'grabbing';
    else if (tool === 'roads' && hover) {
      const key = streetAt(grid, hover, STREET_REACH_PX / camera.zoom);
      cursor = !key ? 'default' : isBoundary(key, plan.cols, plan.rows) ? 'not-allowed' : 'pointer';
    } else if (tool === 'paint') cursor = 'cell';
    canvas.style.cursor = cursor;
  }

  const noMenu = (e: Event): void => e.preventDefault();
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', noMenu);
  const resize = new ResizeObserver(() => requestDraw());
  resize.observe(canvas);
  fit();

  return {
    fit,
    dispose() {
      cancelAnimationFrame(frame);
      unsubscribe();
      resize.disconnect();
      container.replaceChildren();
    },
  };
}

// ----- Drawing -----

interface Pointer {
  hover: Vec2 | null;
  joinFrom: [number, number] | null;
}

function draw(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  state: EditorState,
  city: City | null,
  grid: GridLines,
  cam: Camera,
  pointer: Pointer,
): void {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = GROUND;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Map meters to screen pixels, north up.
  ctx.setTransform(
    cam.zoom * dpr,
    0,
    0,
    -cam.zoom * dpr,
    (w / 2 - cam.x * cam.zoom) * dpr,
    (h / 2 + cam.y * cam.zoom) * dpr,
  );
  const px = 1 / cam.zoom;
  const { plan } = state;

  if (city) drawHighway(ctx, city, px);
  drawBlocks(ctx, plan, grid, city, px);
  drawStreets(ctx, plan, grid, state.tool === 'roads', px);
  drawProblems(ctx, state, grid, px);
  drawPointer(ctx, state, grid, pointer, px);
}

function drawHighway(ctx: CanvasRenderingContext2D, city: City, px: number): void {
  ctx.beginPath();
  city.highwayRing.forEach((p, k) => (k === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.strokeStyle = HIGHWAY;
  ctx.lineWidth = Math.max(18, 4 * px);
  ctx.stroke();
}

/** The rectangle between a block's street lines, shrunk a little so streets show. */
function blockRect(grid: GridLines, range: CellRange, inset: number) {
  const x0 = (grid.xs[range.c0] as number) + inset;
  const x1 = (grid.xs[range.c1 + 1] as number) - inset;
  const y0 = (grid.ys[range.r0] as number) + inset;
  const y1 = (grid.ys[range.r1 + 1] as number) - inset;
  return { x0, y0, x1, y1 };
}

function drawBlocks(
  ctx: CanvasRenderingContext2D,
  plan: CityPlan,
  grid: GridLines,
  city: City | null,
  px: number,
): void {
  const regions = planRegions(plan).map(boundingRange);
  for (const range of regions) {
    const r = blockRect(grid, range, 8);
    const paint = paintOf(plan, range);
    // Unpainted blocks show what the city chose for them, once it's built.
    const built = city?.blocks.find((b) => b.cells.c0 === range.c0 && b.cells.r0 === range.r0);
    ctx.fillStyle = paint
      ? paintColor(paint)
      : built
        ? DISTRICT_COLORS[built.district]
        : AUTO_BLOCK;
    ctx.globalAlpha = paint ? 1 : 0.75;
    ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    ctx.globalAlpha = 1;
    if (paint === 'pond') {
      ctx.fillStyle = '#4a8fc7';
      ctx.beginPath();
      ctx.ellipse(
        (r.x0 + r.x1) / 2,
        (r.y0 + r.y1) / 2,
        (r.x1 - r.x0) * 0.3,
        (r.y1 - r.y0) * 0.27,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }

  // Building footprints from the built city give the map some texture.
  if (city) {
    ctx.fillStyle = 'rgba(40, 45, 60, 0.16)';
    for (const b of city.buildings) {
      const f = b.footprint;
      ctx.fillRect(f.minX, f.minY, f.maxX - f.minX, f.maxY - f.minY);
    }
  }

  // Landmark icons, drawn upright (the map's y axis is flipped).
  for (const range of regions) {
    const paint = paintOf(plan, range);
    if (!paint || !isLandmark(paint)) continue;
    const r = blockRect(grid, range, 0);
    const size = Math.min(r.x1 - r.x0, r.y1 - r.y0) * 0.45;
    ctx.save();
    ctx.translate((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2);
    ctx.scale(1, -1);
    ctx.fillStyle = '#000';
    ctx.font = `${Math.max(size, 12 * px)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(LANDMARK_ICONS[paint], 0, 0);
    ctx.restore();
  }
}

function drawStreets(
  ctx: CanvasRenderingContext2D,
  plan: CityPlan,
  grid: GridLines,
  showRemoved: boolean,
  px: number,
): void {
  const present = planSegments(plan);
  const arterial = (key: string): boolean => isArterial(grid, key);
  ctx.lineCap = 'round';
  for (const key of present) {
    const [a, b] = streetEnds(grid, key);
    ctx.strokeStyle = arterial(key) ? ARTERIAL : STREET;
    ctx.lineWidth = arterial(key) ? 14 : 9;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  if (!showRemoved) return;
  // Where a street was removed: a faint dashed line, so you can click to put it back.
  ctx.strokeStyle = REMOVED;
  ctx.lineWidth = 2 * px;
  ctx.setLineDash([6 * px, 6 * px]);
  for (const key of plan.removed) {
    const [a, b] = streetEnds(grid, key);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function drawProblems(
  ctx: CanvasRenderingContext2D,
  state: EditorState,
  grid: GridLines,
  px: number,
): void {
  ctx.strokeStyle = PROBLEM;
  ctx.fillStyle = PROBLEM;
  for (const problem of state.check.problems) {
    ctx.globalAlpha = 0.35;
    for (const [c, r] of problem.cells) {
      const rect = blockRect(grid, { c0: c, r0: r, c1: c, r1: r }, 0);
      ctx.fillRect(rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(10, 5 * px);
    for (const key of problem.streets) {
      const [a, b] = streetEnds(grid, key);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (const [i, j] of problem.points) {
      ctx.beginPath();
      ctx.arc(grid.xs[i] as number, grid.ys[j] as number, Math.max(14, 9 * px), 0, Math.PI * 2);
      ctx.lineWidth = 4 * px;
      ctx.stroke();
    }
  }
}

function drawPointer(
  ctx: CanvasRenderingContext2D,
  state: EditorState,
  grid: GridLines,
  pointer: Pointer,
  px: number,
): void {
  const { hover, joinFrom } = pointer;
  if (!hover) return;
  ctx.strokeStyle = HOVER;
  ctx.lineWidth = 3 * px;
  if (state.tool === 'roads') {
    const key = streetAt(grid, hover, STREET_REACH_PX * px);
    if (!key || isBoundary(key, state.plan.cols, state.plan.rows)) return;
    const [a, b] = streetEnds(grid, key);
    ctx.lineWidth = 6 * px;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    return;
  }
  const cell = cellAt(grid, hover);
  if (!cell) return;
  const range =
    state.tool === 'blocks' && joinFrom
      ? rangeBetween(joinFrom, cell)
      : blockAt(state.plan, cell[0], cell[1]);
  if (!range) return;
  const r = blockRect(grid, range, 4);
  if (state.tool === 'paint' && state.brush !== 'auto') {
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = paintColor(state.brush);
    ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    ctx.globalAlpha = 1;
  }
  ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  if (state.tool === 'blocks' && joinFrom) {
    // Faint outlines of the squares that will be joined.
    ctx.lineWidth = px;
    for (const [c, rr] of cellsOf(range)) {
      const cr = blockRect(grid, { c0: c, r0: rr, c1: c, r1: rr }, 10);
      ctx.strokeRect(cr.x0, cr.y0, cr.x1 - cr.x0, cr.y1 - cr.y0);
    }
  }
}
