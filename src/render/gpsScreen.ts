import * as THREE from 'three';
import { formatClock } from '../lib/format';
import type { City } from '../sim/city/generateCity';
import { angleDiff, type Polyline, type Rect } from '../sim/geometry';
import type { Route } from '../sim/routing/route';
import { satelliteFor } from '../state/satellite';
import { SCREEN_SIZE } from './carInterior';

/**
 * The GPS on the dashboard: a heading-up map of the roads around the car, the route
 * ahead, the car arrow, and big text for the time left (the study timer).
 *
 * It's a 2D canvas used as a texture on the car's big centre screen. The city's roads
 * are drawn once into a large off-screen picture; each redraw only copies the part
 * around the car, moved and rotated (about 4× cheaper than tracing every road again).
 *
 * Once the 3D engine has photographed the city from above (state/satellite.ts), that
 * satellite picture is used instead of the plain roads, a little dimmed so the route
 * and the timer stand out.
 *
 * Redrawn 30 times a second, so the map glides round in turns instead of stepping.
 * The map also turns a moment behind the car, the way real navigation screens do,
 * which irons out the last small wobbles of the heading.
 */

const WIDTH = 512;
const HEIGHT = 320;
/** Screen pixels per meter: shows roughly 300 m around the car. */
const SCALE = 0.85;
const REDRAW_MS = 1000 / 30;
/** How quickly the map follows the car's heading (s); higher is calmer. */
const TURN_TIME = 0.25;
/** How much of the route ahead to draw (m). */
const ROUTE_AHEAD = 1500;
/** Pixels per meter of the off-screen road picture: a little sharper than the screen. */
const ROADS_SCALE = 1;

const COLORS = {
  background: '#141b26',
  road: '#3a4556',
  wander: '#4f9dff',
  final: '#3ddc84',
  car: '#ffffff',
  text: '#f2f5f9',
  band: 'rgba(10, 14, 20, 0.75)',
  /** Round the satellite picture (open sea), its dimming, and the route's outline. */
  sea: '#22394b',
  dim: 'rgba(8, 12, 20, 0.22)',
  casing: 'rgba(6, 10, 16, 0.9)',
};

export class GpsScreen {
  readonly mesh: THREE.Mesh;
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  /** Every road, drawn once, north up; `roadsArea` is the world area it covers. */
  private readonly roads = document.createElement('canvas');
  private readonly roadsArea: Rect;
  private lastDraw = -Infinity;
  /** The heading the map is drawn at, easing toward the car's (radians). */
  private shownHeading: number | null = null;
  private readonly city: City;

  constructor(city: City) {
    this.city = city;
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.roadsArea = city.bounds;
    drawRoads(this.roads, city);

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    // Keeps the map sharp when the screen is seen at an angle from the driver's seat.
    this.texture.anisotropy = 4;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(SCREEN_SIZE.width, SCREEN_SIZE.height),
      new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false }),
    );
    this.mesh.name = 'gps';
  }

  /**
   * @param s distance along the route where the car is drawn
   * @param heading car heading (radians, sim convention)
   */
  update(
    nowMs: number,
    route: Route,
    s: number,
    heading: number,
    timeLeft: number,
    finalLeg: boolean,
  ): void {
    if (nowMs - this.lastDraw < REDRAW_MS) return;
    const dt = Math.min(0.2, (nowMs - this.lastDraw) / 1000);
    this.lastDraw = nowMs;
    this.shownHeading =
      this.shownHeading === null
        ? heading
        : this.shownHeading +
          angleDiff(this.shownHeading, heading) * (1 - Math.exp(-dt / TURN_TIME));
    heading = this.shownHeading;
    const ctx = this.ctx;
    const car = route.sample(s).pos;
    const photo = satelliteFor(this.city);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = photo ? COLORS.sea : COLORS.background;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // World → screen: car at the lower middle, its heading pointing up the screen.
    ctx.save();
    ctx.translate(WIDTH / 2, HEIGHT * 0.7);
    ctx.scale(SCALE, -SCALE); // flip y so north is up before rotating
    ctx.rotate(Math.PI / 2 - heading);
    ctx.translate(-car.x, -car.y);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // The road picture is north up with y down; place it in world meters.
    ctx.save();
    const area = photo?.area ?? this.roadsArea;
    const k = photo?.scale ?? ROADS_SCALE;
    ctx.transform(1 / k, 0, 0, -1 / k, area.minX, area.maxY);
    ctx.drawImage(photo?.canvas ?? this.roads, 0, 0);
    ctx.restore();
    if (photo) {
      // Dim the picture a touch (in screen space), so the route and car stand out.
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = COLORS.dim;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.restore();
    }

    const ahead = new Path2D();
    const end = Math.min(route.length, s + ROUTE_AHEAD);
    ahead.moveTo(car.x, car.y);
    for (let d = s + 5; d < end; d += 5) {
      const p = route.sample(d).pos;
      ahead.lineTo(p.x, p.y);
    }
    const last = route.sample(end).pos;
    ahead.lineTo(last.x, last.y);
    if (photo) {
      ctx.strokeStyle = COLORS.casing;
      ctx.lineWidth = 11;
      ctx.stroke(ahead);
    }
    ctx.strokeStyle = finalLeg ? COLORS.final : COLORS.wander;
    ctx.lineWidth = 7;
    ctx.stroke(ahead);
    if (finalLeg) {
      ctx.fillStyle = COLORS.final;
      ctx.beginPath();
      ctx.arc(last.x, last.y, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // The car arrow, always pointing up.
    ctx.fillStyle = COLORS.car;
    ctx.beginPath();
    ctx.moveTo(WIDTH / 2, HEIGHT * 0.7 - 16);
    ctx.lineTo(WIDTH / 2 + 11, HEIGHT * 0.7 + 12);
    ctx.lineTo(WIDTH / 2, HEIGHT * 0.7 + 6);
    ctx.lineTo(WIDTH / 2 - 11, HEIGHT * 0.7 + 12);
    ctx.closePath();
    ctx.fill();

    // Time left: the study timer.
    ctx.fillStyle = COLORS.band;
    ctx.fillRect(0, 0, WIDTH, 78);
    ctx.fillStyle = COLORS.text;
    ctx.font = '600 56px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(formatClock(timeLeft), WIDTH / 2, 41);

    this.texture.needsUpdate = true;
  }

  dispose(): void {
    // Lets the browser free the large road picture straight away.
    this.roads.width = 0;
    this.texture.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

function trace(path: Path2D, line: Polyline): void {
  line.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
}

/** Draws every road of the city, north up, into `canvas` at ROADS_SCALE. */
function drawRoads(canvas: HTMLCanvasElement, city: City): void {
  const b = city.bounds;
  canvas.width = Math.ceil((b.maxX - b.minX) * ROADS_SCALE);
  canvas.height = Math.ceil((b.maxY - b.minY) * ROADS_SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(ROADS_SCALE, 0, 0, -ROADS_SCALE, -b.minX * ROADS_SCALE, b.maxY * ROADS_SCALE);
  const path = new Path2D();
  for (const edge of city.graph.edges) {
    if (edge.twin === null || edge.id < edge.twin) trace(path, edge.centerline);
  }
  for (const m of city.graph.movements) trace(path, m.path);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = COLORS.road;
  // 9 screen pixels wide, as before, in meters.
  ctx.lineWidth = 9 / SCALE;
  ctx.stroke(path);
}
