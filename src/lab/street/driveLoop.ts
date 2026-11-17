import type { Polyline, Vec2 } from '../../sim/geometry';
import { Route } from '../../sim/routing/route';
import { poseAt, type VehiclePose } from '../../sim/vehicle/pose';
import { STREET } from './layout';

/**
 * The street lab's car drives a fixed loop: east in the outer lane, a slow U-turn,
 * west in the other outer lane, another U-turn, and round again. Pure TypeScript.
 *
 * The speed is a profile over the loop: cruising on the straights, slow in the
 * U-turns, and never braking or speeding up harder than a calm driver would. From it
 * we precompute how long each meter takes, so the position at any clock time is a
 * table lookup: the car is driven by the real clock, never by counting frames.
 *
 * Traffic cars drive the same loop, just a fixed time behind. They all follow the
 * same position-to-speed rule, so the gaps between them can shrink in the U-turns but
 * can never close: nobody ever drives into anybody.
 */

export const LOOP = {
  /** The U-turns are centred on x = ±turnX. */
  turnX: 190,
  /** Outer lane centre, measured from the middle of the road. */
  laneOffset: STREET.roadHalfWidth - STREET.laneWidth / 2,
  /** Cruising speed on the straights (m/s): about 32 km/h, a calm city pace. */
  cruise: 9,
  /** Sideways acceleration allowed in the U-turns (m/s²); comfortable is under 2. */
  lateralAccel: 1,
  /** Gentle speeding up and braking (m/s²). */
  accel: 0.6,
} as const;

/** The speed table has one entry per this many meters. */
const STEP = 1;

export class DriveLoop {
  /** Length of one lap (m). */
  readonly length: number;
  /** Time for one lap (s). */
  readonly period: number;
  /** Three laps back to back, so the pose's look-ahead and smoothing never hit an end. */
  private readonly route = new Route();
  private readonly speeds: Float64Array;
  private readonly times: Float64Array;
  private readonly ds: number;

  constructor() {
    const lap = loopPath();
    this.length = pathLength(lap);
    const path = [...lap, ...lap, ...lap, lap[0] as Vec2];
    const length = 3 * this.length;
    this.route.push({
      kind: 'edge',
      ref: 0,
      path,
      length,
      cruise: LOOP.cruise,
      max: LOOP.cruise,
      time: length / LOOP.cruise,
      from: 0,
      to: length,
      entryLane: 0,
      exitLane: 0,
      turn: null,
      elevated: false,
      peak: 0,
      flatStart: 0,
      flatEnd: 0,
    });

    const n = Math.ceil(this.length / STEP);
    this.ds = this.length / n;
    this.speeds = speedProfile(n, this.ds, this.length);
    this.times = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      // Average speed over the step; the table wraps round at the end of the lap.
      const v = ((this.speeds[i] as number) + (this.speeds[(i + 1) % n] as number)) / 2;
      this.times[i + 1] = (this.times[i] as number) + this.ds / v;
    }
    this.period = this.times[n] as number;
  }

  /** Distance along the lap (0 to length) at time t (s). */
  distanceAt(t: number): number {
    const tm = mod(t, this.period);
    // Binary search for the step that contains tm.
    let lo = 0;
    let hi = this.times.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.times[mid] as number) <= tm) lo = mid;
      else hi = mid - 1;
    }
    const t0 = this.times[lo] as number;
    const t1 = this.times[lo + 1] as number;
    return (lo + (tm - t0) / (t1 - t0)) * this.ds;
  }

  /** Speed (m/s) at a distance along the lap. */
  speedAt(s: number): number {
    const n = this.speeds.length;
    const x = mod(s, this.length) / this.ds;
    const i = Math.floor(x);
    const a = this.speeds[i % n] as number;
    const b = this.speeds[(i + 1) % n] as number;
    return a + (b - a) * (x - i);
  }

  /** Forward acceleration (m/s²) at a distance: v × dv/ds. */
  accelAt(s: number): number {
    const v0 = this.speedAt(s - 0.5);
    const v1 = this.speedAt(s + 0.5);
    return ((v0 + v1) / 2) * (v1 - v0);
  }

  /** Where the car is at time t (s), ready for the camera and the drawing. */
  poseAt(t: number): VehiclePose {
    const s = this.distanceAt(t);
    return poseAt(this.route, this.length + s, this.speedAt(s));
  }
}

/** The lap: east along the south outer lane, U-turn, west, U-turn. */
export function loopPath(): Polyline {
  const { turnX: x, laneOffset: r } = LOOP;
  const points: Polyline = [];
  const straight = (x0: number, x1: number, y: number): void => {
    const steps = Math.ceil(Math.abs(x1 - x0) / 4);
    for (let i = 0; i < steps; i++) points.push({ x: x0 + ((x1 - x0) * i) / steps, y });
  };
  const arc = (cx: number, a0: number): void => {
    const steps = 32;
    for (let i = 0; i < steps; i++) {
      const a = a0 + (Math.PI * i) / steps;
      points.push({ x: cx + Math.cos(a) * r, y: Math.sin(a) * r });
    }
  };
  // Right-hand traffic: eastbound uses the south side (y < 0). Both U-turns turn left.
  straight(-x, x, -r);
  arc(x, -Math.PI / 2);
  straight(x, -x, r);
  arc(-x, Math.PI / 2);
  return points;
}

/** Length of a closed loop of points, including the piece back to the start. */
function pathLength(points: Polyline): number {
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i] as Vec2;
    const b = points[(i + 1) % points.length] as Vec2;
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

/**
 * Speed at each step of the lap. Start from the fastest allowed everywhere (cruise,
 * or slow enough for the U-turn's curve), then limit how fast speed may change from
 * step to step, both forwards (speeding up) and backwards (braking ahead of a turn).
 * v² may change by at most 2·a·ds per step, which is constant acceleration a.
 */
function speedProfile(n: number, ds: number, lapLength: number): Float64Array {
  const r = LOOP.laneOffset;
  const turnSpeed = Math.sqrt(LOOP.lateralAccel * r);
  const straight = 2 * LOOP.turnX;
  const arcLength = Math.PI * r;
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s = (i * ds) % (lapLength / 2);
    v[i] = s >= straight && s < straight + arcLength ? turnSpeed : LOOP.cruise;
  }
  const dv2 = 2 * LOOP.accel * ds;
  // The lap is a circle, so a few passes let limits carry round past the start.
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < n; i++) {
      const prev = v[(i + n - 1) % n] as number;
      v[i] = Math.min(v[i] as number, Math.sqrt(prev * prev + dv2));
    }
    for (let i = n - 1; i >= 0; i--) {
      const next = v[(i + 1) % n] as number;
      v[i] = Math.min(v[i] as number, Math.sqrt(next * next + dv2));
    }
  }
  return v;
}

const mod = (a: number, m: number): number => ((a % m) + m) % m;
