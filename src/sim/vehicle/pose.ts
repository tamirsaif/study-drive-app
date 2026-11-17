import { angleDiff, type Vec2 } from '../geometry';
import type { Route } from '../routing/route';

/**
 * Where the car is and how it's moving, ready for drawing: position, a smoothed
 * heading, how sharply the road bends, and a point ahead to glance at.
 */
export interface VehiclePose {
  pos: Vec2;
  /** Radians, 0 = east, PI/2 = north. */
  heading: number;
  speed: number;
  /** 1 / turn radius (1/m). Positive bends left, negative right. */
  curvature: number;
  /** A point a little way up the road, for the driver's glance into turns. */
  lookAhead: Vec2;
  /** Height of the road under the car (m): above zero only on bridges. */
  height: number;
  /** Nose-up angle from the road's slope (radians). */
  pitch: number;
}

/**
 * The heading is the average road direction over this far behind and ahead (m).
 * Route lines are chains of straight pieces (highway curves use pieces about 8 m
 * long), so the window must be longer than one piece to round off every corner.
 */
const HEADING_WINDOW = 6;
/** The smallest window, at the very ends of the route (m). */
const END_WINDOW = 0.25;
/** Points sampled across that window; more points give a smoother average. */
const HEADING_SAMPLES = 13;
/** Curvature is the change of that smoothed heading over this distance on each side (m). */
const CURVE_WINDOW = 4;
/** The driver looks this far ahead, plus one second of travel (m). */
const LOOK_AHEAD = 12;

/** Distance between the car's axles (m), for the steering geometry. */
const WHEELBASE = 2.7;
/** Steering-wheel turns per road-wheel turn: a typical car ratio. */
const STEERING_RATIO = 15;
/** About one and a half turns of the wheel each way. */
const MAX_WHEEL_ANGLE = 3 * Math.PI;

/**
 * The car's pose at distance s along the route.
 *
 * Route lines are chains of short straight pieces, so the raw direction jumps at every
 * point where two pieces meet. Taken directly, the steering wheel would twitch left and
 * back at each joint of a long bend. Instead the heading is a weighted average of the
 * road direction around the car (a triangle filter: nearby road counts most), which
 * turns a chain of straight pieces into one smooth, steady turn. The curvature, and so
 * the steering wheel, comes from how that smoothed heading changes.
 */
export function poseAt(route: Route, s: number, speed: number): VehiclePose {
  const length = route.length;
  const clampS = (d: number): number => Math.min(length, Math.max(0, d));
  const pos = route.sample(clampS(s)).pos;
  const heading = smoothHeading(route, s);
  const curvature =
    angleDiff(smoothHeading(route, s - CURVE_WINDOW), smoothHeading(route, s + CURVE_WINDOW)) /
    (2 * CURVE_WINDOW);

  // Slope from the road height just behind and ahead of the car.
  const h0 = route.heightAt(clampS(s - 2));
  const h1 = route.heightAt(clampS(s + 2));
  const run = clampS(s + 2) - clampS(s - 2);
  return {
    pos,
    heading,
    speed,
    curvature,
    lookAhead: route.sample(clampS(s + LOOK_AHEAD + speed)).pos,
    height: route.heightAt(clampS(s)),
    pitch: run > 0 ? Math.atan2(h1 - h0, run) : 0,
  };
}

/**
 * Triangle-weighted average of the road direction around distance s. Each sample is a
 * short chord (the step between two nearby points), not the direction of the piece
 * under it: a chord is the same at any spot on a straight piece, and a leftover piece
 * a few centimetres long can't tip it sideways.
 */
function smoothHeading(route: Route, s: number): number {
  const length = route.length;
  const point = (d: number): Vec2 => route.sample(Math.min(length, Math.max(0, d))).pos;
  // Near either end of the route (pulling out of or into a parking spot) the window
  // shrinks, so it never reaches back into the curve: parked, the car lines up
  // exactly with the straight last piece of road, square to its spot.
  const window = Math.max(END_WINDOW, Math.min(HEADING_WINDOW, s, length - s));
  const half = (HEADING_SAMPLES - 1) / 2;
  const step = window / half;
  let x = 0;
  let y = 0;
  let prev = point(s - window - step / 2);
  for (let k = 0; k < HEADING_SAMPLES; k++) {
    const next = point(s + (k - half) * step + step / 2);
    const weight = 1 - Math.abs(k - half) / (half + 1);
    x += (next.x - prev.x) * weight;
    y += (next.y - prev.y) * weight;
    prev = next;
  }
  // At the very ends of the route all points coincide; fall back to the piece itself.
  return Math.hypot(x, y) > 1e-6
    ? Math.atan2(y, x)
    : route.sample(Math.min(length, Math.max(0, s))).heading;
}

/**
 * Steering-wheel angle for a road curvature, using the simple "bicycle model":
 * road-wheel angle = atan(wheelbase × curvature), times the steering ratio.
 * Positive turns the wheel left (counter-clockwise as the driver sees it).
 */
export function steeringWheelAngle(curvature: number): number {
  const angle = roadWheelAngle(curvature) * STEERING_RATIO;
  return Math.max(-MAX_WHEEL_ANGLE, Math.min(MAX_WHEEL_ANGLE, angle));
}

/** The front road wheels' angle for a road curvature (bicycle model), positive to the left. */
export function roadWheelAngle(curvature: number): number {
  return Math.atan(WHEELBASE * curvature);
}
