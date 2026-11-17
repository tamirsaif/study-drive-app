import type { City } from '../sim/city/generateCity';
import type { Polyline, Rect, Vec2 } from '../sim/geometry';
import { halfWidth } from '../sim/roads/profiles';
import type { RoadType } from '../sim/roads/types';
import type { Route } from '../sim/routing/route';
import { satelliteFor } from '../state/satellite';

/**
 * The big top-down map you can open while driving: the whole city (water, parks,
 * blocks, every road), the road already driven, the route ahead, where you'll park,
 * and the car itself. Plain Canvas 2D, north up.
 *
 * The city never changes, so it's drawn once into an off-screen picture; each frame
 * only copies that picture and draws the route and the car on top. With `satellite`
 * on, the satellite picture of the city (state/satellite.ts) is used instead, as soon
 * as the 3D engine has taken it.
 */

const COLORS = {
  water: '#0f2236',
  /** Round the satellite picture: open sea in daylight. */
  sea: '#30546e',
  /** A dark outline under the route, so it stands out on the satellite picture. */
  casing: 'rgba(8, 12, 18, 0.85)',
  land: '#1a2029',
  block: '#262d38',
  downtown: '#2f3744',
  park: '#1f3a2a',
  lot: '#2a2e35',
  sand: '#5a5140',
  road: '#4a5363',
  highway: '#5d6676',
  driven: 'rgba(160, 172, 190, 0.55)',
  wander: '#4f9dff',
  final: '#3ddc84',
  car: '#ffffff',
  carEdge: '#0b0f15',
};

/** The world area shown and how it maps to the canvas. */
export interface MapView {
  /** World point at the middle of the canvas. */
  center: Vec2;
  /** Canvas pixels per meter. */
  zoom: number;
}

export interface MapTrip {
  route: Route;
  /** How far along the route the car is (m). */
  s: number;
  heading: number;
  /** True once the route ends in a parking spot. */
  finalLeg: boolean;
}

export class CityMap {
  private readonly city: City;
  /** The static city, drawn at `baseZoom` pixels per meter. */
  private readonly base = document.createElement('canvas');
  private readonly baseZoom: number;
  private readonly bounds: Rect;
  private readonly satellite: boolean;

  constructor(city: City, options: { satellite?: boolean } = {}) {
    this.city = city;
    this.satellite = options.satellite ?? false;
    this.bounds = city.bounds;
    const width = this.bounds.maxX - this.bounds.minX;
    const height = this.bounds.maxY - this.bounds.minY;
    // About 2 pixels per meter, capped so the picture stays a few megabytes.
    this.baseZoom = Math.min(2, 3000 / Math.max(width, height));
    this.base.width = Math.ceil(width * this.baseZoom);
    this.base.height = Math.ceil(height * this.baseZoom);
    this.drawCity();
  }

  /** A view that fits the whole city into a canvas of this size. */
  fit(width: number, height: number): MapView {
    const b = this.bounds;
    const zoom = 0.94 * Math.min(width / (b.maxX - b.minX), height / (b.maxY - b.minY));
    return { center: { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }, zoom };
  }

  /** Canvas pixel → world point, for zooming round the mouse. */
  toWorld(view: MapView, width: number, height: number, px: number, py: number): Vec2 {
    return {
      x: view.center.x + (px - width / 2) / view.zoom,
      y: view.center.y - (py - height / 2) / view.zoom,
    };
  }

  /** Draws one frame. `width`/`height` are in canvas pixels. */
  draw(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    view: MapView,
    trip: MapTrip | null,
  ): void {
    const photo = this.satellite ? satelliteFor(this.city) : null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = photo ? COLORS.sea : COLORS.water;
    ctx.fillRect(0, 0, width, height);

    // World → canvas: scale, flip y so north is up, centre the view.
    const k = view.zoom;
    const tx = width / 2 - view.center.x * k;
    const ty = height / 2 + view.center.y * k;
    const b = this.bounds;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      photo?.canvas ?? this.base,
      b.minX * k + tx,
      -b.maxY * k + ty,
      (b.maxX - b.minX) * k,
      (b.maxY - b.minY) * k,
    );
    if (!trip) return;

    ctx.setTransform(k, 0, 0, -k, tx, ty);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const px = 1 / k; // one canvas pixel, in meters
    const { route, s } = trip;
    const driven = routePath(route, 0, s);
    const ahead = routePath(route, s, route.length);
    if (photo) {
      ctx.strokeStyle = COLORS.casing;
      ctx.lineWidth = 5 * px;
      ctx.stroke(driven);
      ctx.lineWidth = 7.5 * px;
      ctx.stroke(ahead);
    }
    ctx.strokeStyle = COLORS.driven;
    ctx.lineWidth = 3 * px;
    ctx.stroke(driven);
    ctx.strokeStyle = trip.finalLeg ? COLORS.final : COLORS.wander;
    ctx.lineWidth = 4.5 * px;
    ctx.stroke(ahead);

    if (trip.finalLeg) {
      const end = route.sample(route.length).pos;
      ctx.fillStyle = COLORS.final;
      ctx.strokeStyle = COLORS.carEdge;
      ctx.lineWidth = 2 * px;
      ctx.beginPath();
      ctx.arc(end.x, end.y, 7 * px, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // The car: an arrow pointing the way it drives, always the same size on screen.
    const car = route.sample(s).pos;
    ctx.save();
    ctx.translate(car.x, car.y);
    ctx.rotate(trip.heading);
    ctx.scale(px, px);
    // A soft light disc under the arrow so it's easy to find on a busy map.
    ctx.fillStyle = 'rgba(79, 157, 255, 0.28)';
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.scale(1.4, 1.4);
    ctx.beginPath();
    ctx.moveTo(13, 0);
    ctx.lineTo(-9, 9);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-9, -9);
    ctx.closePath();
    ctx.fillStyle = COLORS.car;
    ctx.strokeStyle = COLORS.carEdge;
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** The unchanging part: water, land, blocks, parks, car parks and roads. */
  private drawCity(): void {
    const ctx = this.base.getContext('2d');
    if (!ctx) return;
    const b = this.bounds;
    const k = this.baseZoom;
    ctx.setTransform(k, 0, 0, -k, -b.minX * k, b.maxY * k);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const terrain = this.city.scenery?.terrain;
    ctx.fillStyle = COLORS.land;
    if (terrain) {
      for (const poly of terrain.land) fillPolygon(ctx, poly);
      ctx.fillStyle = COLORS.sand;
      fillPolygon(ctx, [...terrain.beach.top, ...[...terrain.beach.bottom].reverse()]);
    } else {
      ctx.fillRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
    }

    for (const block of this.city.blocks) {
      ctx.fillStyle =
        block.use === 'park'
          ? COLORS.park
          : block.use === 'parkingLot'
            ? COLORS.lot
            : block.district === 'downtown'
              ? COLORS.downtown
              : COLORS.block;
      const r = block.lot;
      ctx.fillRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
    }

    // Roads at their real width, highway drawn last so it sits on top of ramps.
    const order: RoadType[] = ['local', 'arterial', 'ramp', 'highway'];
    for (const type of order) {
      ctx.strokeStyle = type === 'highway' ? COLORS.highway : COLORS.road;
      ctx.lineWidth = Math.max(
        2 / k,
        type === 'ramp' ? halfWidth(type) * 2 : halfWidth(type) * 1.6,
      );
      const path = new Path2D();
      for (const edge of this.city.graph.edges) {
        if (edge.type !== type || (edge.twin !== null && edge.id > edge.twin)) continue;
        trace(path, edge.centerline);
      }
      ctx.stroke(path);
    }
    ctx.strokeStyle = COLORS.road;
    ctx.lineWidth = 5;
    const turns = new Path2D();
    for (const m of this.city.graph.movements) trace(turns, m.path);
    ctx.stroke(turns);
  }
}

/** The route between two distances, sampled every few meters. */
function routePath(route: Route, from: number, to: number): Path2D {
  const path = new Path2D();
  if (to <= from) return path;
  const start = route.sample(from).pos;
  path.moveTo(start.x, start.y);
  for (let d = from + 4; d < to; d += 4) {
    const p = route.sample(d).pos;
    path.lineTo(p.x, p.y);
  }
  const end = route.sample(to).pos;
  path.lineTo(end.x, end.y);
  return path;
}

function trace(path: Path2D, line: Polyline): void {
  line.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
}

function fillPolygon(ctx: CanvasRenderingContext2D, poly: Polyline): void {
  ctx.beginPath();
  poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fill();
}
