import * as THREE from 'three';
import { formatClock } from '../lib/format';
import type { City } from '../sim/city/generateCity';
import type { Polyline } from '../sim/geometry';
import type { Route } from '../sim/routing/route';
import { SCREEN_SIZE } from './carInterior';

/**
 * The GPS on the dashboard: a heading-up map of the roads around the car, the route
 * ahead, the car arrow, and big text for the time left (the study timer).
 *
 * It's a 2D canvas used as a texture on the car's big centre screen. The city's roads
 * are traced into one Path2D once; each redraw only moves and rotates the view. Redrawn
 * a few times a second, which is plenty for a map and costs almost nothing.
 */

const WIDTH = 512;
const HEIGHT = 320;
/** Screen pixels per meter: shows roughly 300 m around the car. */
const SCALE = 0.85;
const REDRAW_MS = 200;
/** How much of the route ahead to draw (m). */
const ROUTE_AHEAD = 1500;

const COLORS = {
  background: '#141b26',
  road: '#3a4556',
  wander: '#4f9dff',
  final: '#3ddc84',
  car: '#ffffff',
  text: '#f2f5f9',
  band: 'rgba(10, 14, 20, 0.75)',
};

export class GpsScreen {
  readonly mesh: THREE.Mesh;
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly roads = new Path2D();
  private lastDraw = -Infinity;

  constructor(city: City) {
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    for (const edge of city.graph.edges) {
      if (edge.twin === null || edge.id < edge.twin) trace(this.roads, edge.centerline);
    }
    for (const m of city.graph.movements) trace(this.roads, m.path);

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
    this.lastDraw = nowMs;
    const ctx = this.ctx;
    const car = route.sample(s).pos;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // World → screen: car at the lower middle, its heading pointing up the screen.
    ctx.save();
    ctx.translate(WIDTH / 2, HEIGHT * 0.7);
    ctx.scale(SCALE, -SCALE); // flip y so north is up before rotating
    ctx.rotate(Math.PI / 2 - heading);
    ctx.translate(-car.x, -car.y);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = COLORS.road;
    ctx.lineWidth = 9;
    ctx.stroke(this.roads);

    const ahead = new Path2D();
    const end = Math.min(route.length, s + ROUTE_AHEAD);
    ahead.moveTo(car.x, car.y);
    for (let d = s + 5; d < end; d += 5) {
      const p = route.sample(d).pos;
      ahead.lineTo(p.x, p.y);
    }
    const last = route.sample(end).pos;
    ahead.lineTo(last.x, last.y);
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
    this.texture.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

function trace(path: Path2D, line: Polyline): void {
  line.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
}
