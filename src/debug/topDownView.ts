import type { BlockUse, District } from '../sim/city/districts';
import { generateCity, type City } from '../sim/city/generateCity';
import type { Polyline } from '../sim/geometry';
import { LANE_WIDTH } from '../sim/roads/profiles';
import type { NodeKind, RoadType, TurnKind } from '../sim/roads/types';
import type { Seed } from '../sim/rng';
import { ROUTE_PREFERENCES, type RoutePreference } from '../sim/routing/randomWalk';
import { STEP, Trip } from '../sim/trip/trip';

/**
 * A flat 2D map of the generated city for checking the generator by eye: blocks by
 * district, roads by type, lanes with direction arrows, turn curves, nodes and
 * parking spots. The Drive panel runs a real Trip and animates a dot along its route,
 * sped up, to check the pacing by eye. Plain Canvas 2D, opened with ?debug=map; it only
 * reads the simulation, never changes it.
 */

const DISTRICT_COLORS: Record<District, string> = {
  downtown: '#8f9bb3',
  commercial: '#e3bd84',
  residential: '#efd8a6',
  suburban: '#f3ece0',
};
const USE_COLORS: Partial<Record<BlockUse, string>> = { park: '#6fb86a', parkingLot: '#c4c4c4' };
const ROAD_COLORS: Record<RoadType, string> = {
  local: '#61656f',
  arterial: '#4f535d',
  highway: '#3b3f49',
  ramp: '#555a66',
};
const NODE_COLORS: Record<NodeKind, string> = {
  intersection: '#1f2430',
  bend: '#8a8f99',
  rampJunction: '#9b5de5',
  merge: '#00a6ed',
  diverge: '#f15bb5',
};
const TURN_COLORS: Record<TurnKind, string> = {
  straight: 'rgba(255, 196, 61, 0.9)',
  left: 'rgba(231, 111, 81, 0.9)',
  right: 'rgba(42, 157, 143, 0.9)',
};
const GROUND = '#e4e8dc';
const SPOT_COLOR = '#3a86ff';
const ROUTE_PAST = 'rgba(235, 235, 240, 0.85)';
const ROUTE_WANDER = '#2f6fed';
const ROUTE_FINAL = '#18a058';
const CAR_COLOR = '#e63946';

interface Camera {
  /** World point at the centre of the screen. */
  x: number;
  y: number;
  /** Pixels per meter. */
  zoom: number;
}

interface Layers {
  lanes: boolean;
  turns: boolean;
  nodes: boolean;
  parking: boolean;
}

/** The city's static drawing, built once per city and reused every frame. */
interface CityPaths {
  surface: Map<string, Path2D>;
  bridges: Path2D;
  laneMarks: Path2D;
  arrows: Path2D;
  turns: Map<TurnKind, Path2D>;
}

/** A trip being animated on the map. */
interface DriveSession {
  trip: Trip;
  seed: number;
  /** Trip time and real time (ms) when the playback speed was last set. */
  baseTripTime: number;
  baseRealMs: number;
  speedUp: number;
  /** Cached route drawing, rebuilt when the route or the car's segment changes. */
  routeKey: string;
  past: Path2D;
  ahead: Path2D;
}

const SPEED_UPS = [1, 10, 60, 600];
const TRIP_MINUTES = [5, 25, 60, 180];

export interface TopDownView {
  dispose(): void;
}

/** "42" becomes the number 42 so it matches generateCity(42); anything else stays text. */
export function parseSeed(text: string): Seed {
  return /^\d+$/.test(text.trim()) ? Number(text.trim()) : text;
}

export function mountTopDownView(
  container: HTMLElement,
  initialSeed: string,
  onSeedChange: (seed: string) => void,
): TopDownView {
  container.replaceChildren();
  container.style.position = 'relative';
  container.style.width = '100%';
  container.style.height = '100%';
  container.style.background = GROUND;

  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;cursor:grab;touch-action:none';
  container.append(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available');

  const layers: Layers = { lanes: true, turns: false, nodes: true, parking: true };
  const panel = buildPanel(container, initialSeed, layers, {
    regenerate: (seed) => load(seed),
    redraw: () => requestDraw(),
    startTrip: (minutes, preference) => startTrip(minutes, preference),
    stopTrip: () => stopTrip(),
    setSpeedUp: (speedUp) => setSpeedUp(speedUp),
  });

  let city: City;
  let paths: CityPaths;
  let camera: Camera = { x: 0, y: 0, zoom: 1 };
  let frame = 0;
  let drive: DriveSession | null = null;

  function load(seedText: string): void {
    stopTrip();
    const started = performance.now();
    city = generateCity(parseSeed(seedText));
    const ms = performance.now() - started;
    paths = buildCityPaths(city);
    camera = fitCamera(city, canvas.clientWidth, canvas.clientHeight);
    panel.showStats(statsText(city, seedText, ms));
    onSeedChange(seedText);
    requestDraw();
  }

  function startTrip(minutes: number, preference: RoutePreference): void {
    const seed = Math.floor(Math.random() * 1_000_000);
    // Debug trips always run in heavy traffic, the hardest case for pacing.
    const trip = new Trip({ city, duration: minutes * 60, preference, seed, traffic: 'heavy' });
    drive = {
      trip,
      seed,
      baseTripTime: 0,
      baseRealMs: performance.now(),
      speedUp: panel.speedUp(),
      routeKey: '',
      past: new Path2D(),
      ahead: new Path2D(),
    };
    requestDraw();
  }

  function stopTrip(): void {
    drive = null;
    panel.showDrive('');
    requestDraw();
  }

  /** Trip time now: real time since the last speed change, sped up. */
  function tripTime(d: DriveSession): number {
    return d.baseTripTime + ((performance.now() - d.baseRealMs) / 1000) * d.speedUp;
  }

  function setSpeedUp(speedUp: number): void {
    if (!drive) return;
    // Re-base so changing speed never jumps the car.
    drive.baseTripTime = tripTime(drive);
    drive.baseRealMs = performance.now();
    drive.speedUp = speedUp;
  }

  function requestDraw(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const g = ctx as CanvasRenderingContext2D;
      const t = drive ? tripTime(drive) : 0;
      if (drive) {
        drive.trip.advanceTo(t);
        if (panel.follow()) {
          const car = drive.trip.route.sample(drive.trip.displayDistance(t)).pos;
          camera.x = car.x;
          camera.y = car.y;
        }
      }
      draw(g, canvas, city, paths, camera, layers);
      if (drive) {
        drawDrive(g, drive, t, camera);
        panel.showDrive(driveText(drive, t));
        // Keep animating until the car has parked.
        if (drive.trip.phase !== 'parked') requestDraw();
      }
    });
  }

  // Pan by dragging, zoom with the wheel around the cursor.
  let drag: { x: number; y: number } | null = null;
  const onDown = (e: PointerEvent): void => {
    drag = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
  };
  const onMove = (e: PointerEvent): void => {
    if (!drag) return;
    camera.x -= (e.clientX - drag.x) / camera.zoom;
    camera.y += (e.clientY - drag.y) / camera.zoom;
    drag = { x: e.clientX, y: e.clientY };
    requestDraw();
  };
  const onUp = (): void => {
    drag = null;
    canvas.style.cursor = 'grab';
  };
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left - rect.width / 2;
    const sy = e.clientY - rect.top - rect.height / 2;
    // Keep the world point under the cursor fixed while zooming.
    const wx = camera.x + sx / camera.zoom;
    const wy = camera.y - sy / camera.zoom;
    camera.zoom = Math.min(40, Math.max(0.1, camera.zoom * Math.exp(-e.deltaY * 0.0015)));
    camera.x = wx - sx / camera.zoom;
    camera.y = wy + sy / camera.zoom;
    requestDraw();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  const resize = new ResizeObserver(() => requestDraw());
  resize.observe(canvas);

  load(initialSeed);

  return {
    dispose() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      container.replaceChildren();
    },
  };
}

function fitCamera(city: City, width: number, height: number): Camera {
  const b = city.bounds;
  const zoom = Math.min(width / (b.maxX - b.minX), height / (b.maxY - b.minY)) * 0.95;
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, zoom: zoom || 0.5 };
}

function draw(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  city: City,
  paths: CityPaths,
  cam: Camera,
  layers: Layers,
): void {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  // World meters → screen pixels, with y flipped so north is up.
  ctx.setTransform(
    dpr * cam.zoom,
    0,
    0,
    -dpr * cam.zoom,
    dpr * (w / 2 - cam.x * cam.zoom),
    dpr * (h / 2 + cam.y * cam.zoom),
  );
  const px = 1 / cam.zoom; // one screen pixel, in meters
  ctx.fillStyle = GROUND;
  ctx.fillRect(cam.x - w * px, cam.y - h * px, 2 * w * px, 2 * h * px);
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';

  for (const block of city.blocks) {
    const r = block.lot;
    ctx.fillStyle = USE_COLORS[block.use] ?? DISTRICT_COLORS[block.district];
    ctx.fillRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
  }

  ctx.lineWidth = LANE_WIDTH + 0.4;
  for (const [color, path] of paths.surface) {
    ctx.strokeStyle = color;
    ctx.stroke(path);
  }
  // Bridges: a pale outline, then the deck, so they read as passing over.
  ctx.strokeStyle = '#f4f4f4';
  ctx.lineWidth = LANE_WIDTH + 2;
  ctx.stroke(paths.bridges);
  ctx.strokeStyle = ROAD_COLORS.ramp;
  ctx.lineWidth = LANE_WIDTH;
  ctx.stroke(paths.bridges);

  if (layers.lanes && cam.zoom > 1.5) {
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = Math.max(0.15, px);
    ctx.stroke(paths.laneMarks);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fill(paths.arrows);
  }

  if (layers.turns) {
    ctx.lineWidth = Math.max(0.2, 1.5 * px);
    for (const [turn, path] of paths.turns) {
      ctx.strokeStyle = TURN_COLORS[turn];
      ctx.stroke(path);
    }
  }

  if (layers.parking) {
    ctx.fillStyle = SPOT_COLOR;
    for (const spot of city.parking) {
      const [len, wid] = spot.kind === 'curb' ? [5.6, 2.1] : [4.6, 2.3];
      ctx.save();
      ctx.translate(spot.pos.x, spot.pos.y);
      ctx.rotate(spot.heading);
      ctx.fillRect(-len / 2, -wid / 2, len, wid);
      ctx.restore();
    }
    ctx.fillStyle = '#ffffff';
    for (const lot of city.lots) {
      ctx.beginPath();
      ctx.arc(lot.entrance.x, lot.entrance.y, Math.max(1.5, 3 * px), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (layers.nodes) {
    const radius = Math.max(1, 3 * px);
    for (const node of city.graph.nodes) {
      ctx.fillStyle = NODE_COLORS[node.kind];
      ctx.beginPath();
      ctx.arc(node.pos.x, node.pos.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/**
 * Builds the city's road drawing once. Every lane and turn curve is batched into one
 * path per colour, so the whole city is a handful of draw calls per frame.
 */
function buildCityPaths(city: City): CityPaths {
  const { edges, movements } = city.graph;
  const surface = new Map<string, Path2D>();
  const addTo = (color: string, line: Polyline): void => {
    let path = surface.get(color);
    if (!path) surface.set(color, (path = new Path2D()));
    tracePolyline(path, line);
  };
  const bridges = new Path2D();
  const laneMarks = new Path2D();
  const arrows = new Path2D();
  for (const edge of edges) {
    for (const lane of edge.laneCenterlines) {
      if (edge.elevated) tracePolyline(bridges, lane);
      else addTo(ROAD_COLORS[edge.type], lane);
      tracePolyline(laneMarks, lane);
      addArrow(arrows, lane);
    }
  }
  const turns = new Map<TurnKind, Path2D>();
  for (const m of movements) {
    const from = edges[m.fromEdge];
    if (from?.elevated || edges[m.toEdge]?.elevated) tracePolyline(bridges, m.path);
    else if (from) addTo(ROAD_COLORS[from.type], m.path);
    let path = turns.get(m.turn);
    if (!path) turns.set(m.turn, (path = new Path2D()));
    tracePolyline(path, m.path);
  }
  return { surface, bridges, laneMarks, arrows, turns };
}

/** The trip's route (grey behind the car, blue or green ahead), the spot and the car. */
function drawDrive(ctx: CanvasRenderingContext2D, d: DriveSession, t: number, cam: Camera): void {
  const { trip } = d;
  const route = trip.route;
  const s = trip.displayDistance(t);
  const index = route.indexAt(s);
  const key = `${route.version}:${index}`;
  if (key !== d.routeKey) {
    d.routeKey = key;
    d.past = new Path2D();
    d.ahead = new Path2D();
    route.segments.forEach((seg, i) => tracePolyline(i < index ? d.past : d.ahead, seg.path));
  }
  const px = 1 / cam.zoom;
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.2, 3 * px);
  ctx.strokeStyle = ROUTE_PAST;
  ctx.stroke(d.past);
  ctx.strokeStyle = trip.phase === 'cruising' ? ROUTE_WANDER : ROUTE_FINAL;
  ctx.stroke(d.ahead);

  const ring = (x: number, y: number, color: string): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(0.8, 2.5 * px);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(6, 9 * px), 0, Math.PI * 2);
    ctx.stroke();
  };
  ring(trip.startSpot.pos.x, trip.startSpot.pos.y, ROUTE_PAST);
  if (trip.spot) ring(trip.spot.pos.x, trip.spot.pos.y, ROUTE_FINAL);

  drawTraffic(ctx, trip, t, px);

  // The car: a triangle pointing where it's heading, at least a few pixels big.
  const { pos, heading } = route.sample(s);
  const size = Math.max(4, 8 * px);
  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.rotate(heading);
  ctx.fillStyle = CAR_COLOR;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(0.4, 1.5 * px);
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(-size * 0.7, size * 0.6);
  ctx.lineTo(-size * 0.7, -size * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

const LIGHT_COLORS = { green: '#2fd26b', yellow: '#ffc21a', red: '#ff3b2f' };

/** Traffic lights as a dot at each stop line, and AI cars as small rectangles. */
function drawTraffic(ctx: CanvasRenderingContext2D, trip: Trip, t: number, px: number): void {
  const world = trip.traffic;
  if (!world) return;
  const { graph } = world.tracks.city;
  for (const signal of world.signals) {
    for (const edgeId of [...signal.plan.groups[0], ...signal.plan.groups[1]]) {
      const edge = graph.edges[edgeId];
      const end = edge?.centerline[edge.centerline.length - 1];
      if (!end) continue;
      ctx.fillStyle = LIGHT_COLORS[signal.colorFor(edgeId)];
      ctx.beginPath();
      ctx.arc(end.x, end.y, Math.max(1.5, 3 * px), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const alpha = Math.min(1, Math.max(0, (t - trip.time) / STEP));
  ctx.fillStyle = '#f2f2f2';
  ctx.strokeStyle = '#333';
  ctx.lineWidth = Math.max(0.2, 0.8 * px);
  for (const car of world.cars) {
    if (!car.active) continue;
    const { pos, heading } = world.carPose(car, alpha);
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(heading);
    ctx.fillRect(-2.25, -0.9, 4.5, 1.8);
    ctx.strokeRect(-2.25, -0.9, 4.5, 1.8);
    ctx.restore();
  }
}

const PHASE_LABELS = {
  cruising: 'wandering',
  finalLeg: 'heading to the spot',
  arriving: 'arriving',
  parked: 'parked',
} as const;

function clockText(seconds: number): string {
  const sign = seconds < 0 ? '-' : '';
  const total = Math.round(Math.abs(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h > 0 ? `${sign}${h}:${String(m).padStart(2, '0')}:${sec}` : `${sign}${m}:${sec}`;
}

function driveText(d: DriveSession, t: number): string {
  const { trip } = d;
  const lines = [
    `trip seed ${d.seed} · ${d.speedUp}× speed · ${PHASE_LABELS[trip.phase]}`,
    `time left ${clockText(Math.max(0, trip.duration - Math.min(t, trip.duration)))} · ` +
      `${(trip.speed * 3.6).toFixed(0)} km/h · pace ${trip.phase === 'parked' ? '–' : `${(trip.pace * 100).toFixed(0)}%`}`,
    `driven ${(trip.distance / 1000).toFixed(2)} km · re-plans ${trip.stats.replans}`,
  ];
  if (trip.arrivalTime !== null) {
    const error = trip.arrivalTime - trip.duration;
    lines.push(`parked ${Math.abs(error).toFixed(1)} s ${error <= 0 ? 'early' : 'late'} ✔`);
  }
  return lines.join('\n');
}

function tracePolyline(path: Path2D, line: Polyline): void {
  line.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
}

/** A small triangle in the middle of a lane showing its direction of travel. */
function addArrow(path: Path2D, lane: Polyline): void {
  if (lane.length < 2) return;
  const k = Math.floor((lane.length - 1) / 2);
  const a = lane[k];
  const b = lane[k + 1];
  if (!a || !b) return;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const dx = (b.x - a.x) / len;
  const dy = (b.y - a.y) / len;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  path.moveTo(mx + dx * 1.6, my + dy * 1.6);
  path.lineTo(mx - dx * 1.2 - dy * 0.9, my - dy * 1.2 + dx * 0.9);
  path.lineTo(mx - dx * 1.2 + dy * 0.9, my - dy * 1.2 - dx * 0.9);
  path.closePath();
}

function statsText(city: City, seed: string, ms: number): string {
  const { nodes, edges, movements } = city.graph;
  // Count each two-way street once.
  const roadKm =
    edges.filter((e) => e.twin === null || e.id < e.twin).reduce((sum, e) => sum + e.length, 0) /
    1000;
  const merged = city.blocks.filter((b) => b.cells.c1 > b.cells.c0 || b.cells.r1 > b.cells.r0);
  return [
    `seed "${seed}"  ·  generated in ${ms.toFixed(0)} ms`,
    `${nodes.length} nodes · ${edges.length} edges · ${movements.length} turn curves`,
    `${roadKm.toFixed(1)} km of road · ${city.interchanges.length} interchanges`,
    `${city.blocks.length} blocks (${merged.length} merged)`,
    `${city.parking.length} parking spots · ${city.lots.length} lots`,
  ].join('\n');
}

interface PanelActions {
  regenerate(seed: string): void;
  redraw(): void;
  startTrip(minutes: number, preference: RoutePreference): void;
  stopTrip(): void;
  setSpeedUp(speedUp: number): void;
}

interface Panel {
  showStats(text: string): void;
  showDrive(text: string): void;
  speedUp(): number;
  follow(): boolean;
}

/** Seed box, layer toggles, stats and a legend, floating over the map. */
function buildPanel(
  container: HTMLElement,
  initialSeed: string,
  layers: Layers,
  actions: PanelActions,
): Panel {
  const panel = document.createElement('div');
  panel.style.cssText =
    'position:absolute;top:12px;left:12px;max-width:calc(100% - 48px);padding:10px 12px;' +
    'background:rgba(255,255,255,0.92);border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,0.15);' +
    'font:12px/1.5 system-ui,sans-serif;color:#1f2430';

  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:6px';
  const input = document.createElement('input');
  input.value = initialSeed;
  input.setAttribute('aria-label', 'Seed');
  input.style.cssText = 'width:110px;font:inherit;padding:2px 6px';
  const go = button('Generate', () => actions.regenerate(input.value));
  const random = button('Random seed', () => {
    input.value = String(Math.floor(Math.random() * 1_000_000));
    actions.regenerate(input.value);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') actions.regenerate(input.value);
  });
  row.append(input, go, random);

  const toggles = document.createElement('div');
  toggles.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin-bottom:6px';
  for (const key of ['lanes', 'turns', 'nodes', 'parking'] as const) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = layers[key];
    box.addEventListener('change', () => {
      layers[key] = box.checked;
      actions.redraw();
    });
    label.append(box, ` ${key}`);
    toggles.append(label);
  }

  const stats = document.createElement('pre');
  stats.style.cssText = 'margin:0 0 6px;font:inherit;white-space:pre-wrap';

  const legend = document.createElement('div');
  legend.style.cssText = 'display:flex;gap:4px 10px;flex-wrap:wrap';
  const entries: Array<[string, string]> = [
    ...Object.entries(DISTRICT_COLORS),
    ['park', USE_COLORS.park as string],
    ['parking lot', USE_COLORS.parkingLot as string],
    ['parking spot', SPOT_COLOR],
    ['intersection', NODE_COLORS.intersection],
    ['bend', NODE_COLORS.bend],
    ['ramp junction', NODE_COLORS.rampJunction],
    ['merge', NODE_COLORS.merge],
    ['diverge', NODE_COLORS.diverge],
    ['route ahead', ROUTE_WANDER],
    ['final leg', ROUTE_FINAL],
    ['car', CAR_COLOR],
    ['left turn', TURN_COLORS.left],
    ['right turn', TURN_COLORS.right],
    ['straight', TURN_COLORS.straight],
  ];
  for (const [name, color] of entries) {
    const item = document.createElement('span');
    const swatch = document.createElement('span');
    swatch.style.cssText = `display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px;background:${color}`;
    item.append(swatch, name);
    legend.append(item);
  }

  // The legend folds away so it doesn't cover the map on small screens.
  const legendBox = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Legend';
  summary.style.cursor = 'pointer';
  legend.style.marginTop = '4px';
  legendBox.append(summary, legend);

  // Drive: run a real trip and watch the dot, sped up.
  const driveRow = document.createElement('div');
  driveRow.style.cssText =
    'display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:8px 0 4px;' +
    'padding-top:8px;border-top:1px solid rgba(0,0,0,0.1)';
  const minutes = select(
    'Trip length',
    TRIP_MINUTES.map((m) => [String(m), `${m} min`]),
    '25',
  );
  const preference = select(
    'Route preference',
    ROUTE_PREFERENCES.map((p) => [p, p]),
    'normal',
  );
  const speed = select(
    'Playback speed',
    SPEED_UPS.map((x) => [String(x), `${x}×`]),
    '60',
  );
  speed.addEventListener('change', () => actions.setSpeedUp(Number(speed.value)));
  const start = button('Start trip', () =>
    actions.startTrip(Number(minutes.value), preference.value as RoutePreference),
  );
  const stop = button('Stop', () => actions.stopTrip());
  const followLabel = document.createElement('label');
  const followBox = document.createElement('input');
  followBox.type = 'checkbox';
  followLabel.append(followBox, ' follow');
  driveRow.append(minutes, preference, speed, start, stop, followLabel);
  const driveStatus = document.createElement('pre');
  driveStatus.style.cssText = 'margin:0 0 6px;font:inherit;white-space:pre-wrap';

  panel.append(row, toggles, stats, driveRow, driveStatus, legendBox);
  container.append(panel);
  return {
    showStats: (text) => {
      stats.textContent = text;
    },
    showDrive: (text) => {
      if (driveStatus.textContent !== text) driveStatus.textContent = text;
    },
    speedUp: () => Number(speed.value),
    follow: () => followBox.checked,
  };
}

function select(label: string, options: Array<[string, string]>, value: string): HTMLSelectElement {
  const el = document.createElement('select');
  el.setAttribute('aria-label', label);
  el.style.cssText = 'font:inherit;padding:1px 2px';
  for (const [v, text] of options) {
    const option = document.createElement('option');
    option.value = v;
    option.textContent = text;
    el.append(option);
  }
  el.value = value;
  return el;
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.style.cssText = 'font:inherit;padding:2px 8px;cursor:pointer';
  b.addEventListener('click', onClick);
  return b;
}
