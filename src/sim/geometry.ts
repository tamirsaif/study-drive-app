/**
 * 2D geometry on the ground plane. Units are meters; x points east, y points north.
 * (The renderer maps sim y to Three.js -z.)
 */

export interface Vec2 {
  x: number;
  y: number;
}

export type Polyline = Vec2[];

export const vec = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
/** z of the 3D cross product: positive when b is counter-clockwise (to the left) of a. */
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const length = (a: Vec2): number => Math.hypot(a.x, a.y);
export const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

export function normalize(a: Vec2): Vec2 {
  const len = length(a);
  return len === 0 ? { x: 0, y: 0 } : { x: a.x / len, y: a.y / len };
}

/** Unit vector pointing to the right of a direction (right-hand traffic drives here). */
export const rightOf = (dir: Vec2): Vec2 => normalize({ x: dir.y, y: -dir.x });

export const headingOf = (dir: Vec2): number => Math.atan2(dir.y, dir.x);
export const fromHeading = (heading: number): Vec2 => ({
  x: Math.cos(heading),
  y: Math.sin(heading),
});

/** Smallest signed angle from a to b, in (-PI, PI]. Positive means a left turn. */
export function angleDiff(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

/** Reads an array slot that must exist; keeps noUncheckedIndexedAccess honest. */
export function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Index ${index} out of range (length ${items.length})`);
  return item;
}

export function polylineLength(points: Polyline): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(at(points, i - 1), at(points, i));
  return total;
}

/** Direction of travel at the start of a polyline. */
export const startDirection = (points: Polyline): Vec2 =>
  normalize(sub(at(points, 1), at(points, 0)));

/** Direction of travel at the end of a polyline. */
export const endDirection = (points: Polyline): Vec2 =>
  normalize(sub(at(points, points.length - 1), at(points, points.length - 2)));

/** Position and direction at distance s along a polyline (clamped to its ends). */
export function pointAlong(points: Polyline, s: number): { pos: Vec2; dir: Vec2 } {
  let remaining = Math.max(0, s);
  for (let i = 1; i < points.length; i++) {
    const a = at(points, i - 1);
    const b = at(points, i);
    const seg = distance(a, b);
    if (remaining <= seg || i === points.length - 1) {
      const t = seg === 0 ? 0 : Math.min(1, remaining / seg);
      return { pos: lerp(a, b, t), dir: normalize(sub(b, a)) };
    }
    remaining -= seg;
  }
  throw new Error('pointAlong needs at least two points');
}

/** The part of a polyline between distances s0 and s1 from its start. */
export function slicePolyline(points: Polyline, s0: number, s1: number): Polyline {
  const out: Polyline = [pointAlong(points, s0).pos];
  let travelled = 0;
  for (let i = 1; i < points.length; i++) {
    travelled += distance(at(points, i - 1), at(points, i));
    if (travelled > s0 + 1e-9 && travelled < s1 - 1e-9) out.push(at(points, i));
  }
  out.push(pointAlong(points, s1).pos);
  return out;
}

/**
 * Shifts a polyline sideways by `offset` meters (positive = to the right of travel).
 * Each vertex moves along the average of its neighbouring segment normals, stretched
 * at bends so both sides stay exactly `offset` away (a miter join).
 */
export function offsetPolyline(input: Polyline, offset: number): Polyline {
  // Duplicate points have no direction and would bend the offset line.
  const points = input.filter((p, i) => i === 0 || distance(p, at(input, i - 1)) > 1e-6);
  if (offset === 0) return points.map((p) => ({ ...p }));
  const n = points.length;
  return points.map((p, i) => {
    const before = i > 0 ? rightOf(sub(p, at(points, i - 1))) : null;
    const after = i < n - 1 ? rightOf(sub(at(points, i + 1), p)) : null;
    const normal = before && after ? normalize(add(before, after)) : (before ?? after);
    if (!normal) return { ...p };
    const cosHalf = before && after ? Math.max(0.5, dot(normal, before)) : 1;
    return add(p, scale(normal, offset / cosHalf));
  });
}

/** Point on a cubic Bezier curve at parameter t in [0, 1]. */
export function cubicBezierPoint(c: readonly [Vec2, Vec2, Vec2, Vec2], t: number): Vec2 {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const d = 3 * u * t * t;
  const e = t * t * t;
  return {
    x: a * c[0].x + b * c[1].x + d * c[2].x + e * c[3].x,
    y: a * c[0].y + b * c[1].y + d * c[2].y + e * c[3].y,
  };
}

/** Samples a cubic Bezier into `segments` straight pieces. */
export function sampleCubicBezier(
  c: readonly [Vec2, Vec2, Vec2, Vec2],
  segments: number,
): Polyline {
  const out: Polyline = [];
  for (let i = 0; i <= segments; i++) out.push(cubicBezierPoint(c, i / segments));
  return out;
}

/** Axis-aligned rectangle. */
export interface Rect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const rectContains = (r: Rect, p: Vec2): boolean =>
  p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;

export const rectCenter = (r: Rect): Vec2 => ({
  x: (r.minX + r.maxX) / 2,
  y: (r.minY + r.maxY) / 2,
});

/**
 * Rounds the corners of a path of straight lines into circular arcs, like a car
 * turning at each corner. `radii[i]` is the wished radius at corner i (the inner
 * points). Where two corners are too close for their full arcs, both shrink to fit.
 * Returns the smooth path and the tightest radius actually used.
 */
export function roundCorners(
  corners: Polyline,
  radii: readonly number[],
): { path: Polyline; tightest: number } {
  const points = corners.filter((p, i) => i === 0 || distance(p, at(corners, i - 1)) > 1e-6);
  const path: Polyline = [at(points, 0)];
  let tightest = Infinity;
  const last = points.length - 1;
  for (let i = 1; i < last; i++) {
    const a = at(points, i - 1);
    const p = at(points, i);
    const b = at(points, i + 1);
    const d1 = normalize(sub(p, a));
    const d2 = normalize(sub(b, p));
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2))));
    if (turn < 1e-3) continue; // straight on: no corner
    // Each straight piece is shared by the corners at its two ends.
    const before = distance(a, p) * (i === 1 ? 1 : 0.5);
    const after = distance(p, b) * (i === last - 1 ? 1 : 0.5);
    const wanted = (radii[i - 1] ?? radii[radii.length - 1] ?? 5) * Math.tan(turn / 2);
    const tangent = Math.min(wanted, before, after);
    const radius = tangent / Math.tan(turn / 2);
    tightest = Math.min(tightest, radius);
    const start = sub(p, scale(d1, tangent));
    const left = cross(d1, d2) > 0;
    const normal = left ? { x: -d1.y, y: d1.x } : { x: d1.y, y: -d1.x };
    const centre = add(start, scale(normal, radius));
    const from = Math.atan2(start.y - centre.y, start.x - centre.x);
    const steps = Math.max(2, Math.ceil(turn / ARC_STEP));
    for (let k = 0; k <= steps; k++) {
      const angle = from + (left ? 1 : -1) * turn * (k / steps);
      path.push({ x: centre.x + Math.cos(angle) * radius, y: centre.y + Math.sin(angle) * radius });
    }
  }
  path.push(at(points, last));
  return { path, tightest };
}

/** Arcs from roundCorners are drawn with a point every this many radians (about 6°). */
const ARC_STEP = 0.1;
