import { angleDiff, distance, headingOf, sub, type Vec2 } from '../geometry';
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

/** Heading is measured between points this far behind and ahead (m). */
const HEADING_WINDOW = 2;
/** Curvature is measured over this distance on each side (m). */
const CURVE_WINDOW = 3;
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
 * Route lines are chains of short straight pieces, so the raw direction "ticks" at
 * every point. Measuring the heading between points 2 m behind and 2 m ahead smooths
 * that out, so the camera never shakes.
 */
export function poseAt(route: Route, s: number, speed: number): VehiclePose {
  const length = route.length;
  const at = (d: number): Vec2 => route.sample(Math.min(length, Math.max(0, d))).pos;
  const pos = at(s);

  const behind = at(s - HEADING_WINDOW);
  const ahead = at(s + HEADING_WINDOW);
  const heading =
    distance(behind, ahead) > 0.01 ? headingOf(sub(ahead, behind)) : route.sample(s).heading;

  const a = at(s - CURVE_WINDOW);
  const b = at(s + CURVE_WINDOW);
  const span = distance(a, pos) + distance(pos, b);
  const curvature =
    distance(a, pos) > 0.01 && distance(pos, b) > 0.01 && span > 0
      ? (2 * angleDiff(headingOf(sub(pos, a)), headingOf(sub(b, pos)))) / span
      : 0;

  // Slope from the road height just behind and ahead of the car.
  const clampS = (d: number): number => Math.min(length, Math.max(0, d));
  const h0 = route.heightAt(clampS(s - HEADING_WINDOW));
  const h1 = route.heightAt(clampS(s + HEADING_WINDOW));
  const run = clampS(s + HEADING_WINDOW) - clampS(s - HEADING_WINDOW);
  return {
    pos,
    heading,
    speed,
    curvature,
    lookAhead: at(s + LOOK_AHEAD + speed),
    height: route.heightAt(clampS(s)),
    pitch: run > 0 ? Math.atan2(h1 - h0, run) : 0,
  };
}

/**
 * Steering-wheel angle for a road curvature, using the simple "bicycle model":
 * road-wheel angle = atan(wheelbase × curvature), times the steering ratio.
 * Positive turns the wheel left (counter-clockwise as the driver sees it).
 */
export function steeringWheelAngle(curvature: number): number {
  const angle = Math.atan(WHEELBASE * curvature) * STEERING_RATIO;
  return Math.max(-MAX_WHEEL_ANGLE, Math.min(MAX_WHEEL_ANGLE, angle));
}
