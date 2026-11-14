/**
 * The windshield wipers, as a pure function of time. The 3D blades and the clearing
 * of raindrops both ask this module, so they always agree.
 *
 * Coordinates are on the glass, in meters: u runs across (−left, +right of centre),
 * v runs up from the bottom edge. Each blade turns around a pivot at the bottom.
 * Angle 0 is the parked position, lying flat and pointing right; the blades sweep
 * up and over to the left, like a left-hand-drive car.
 */

/** One full wipe (up and back) plus the pause after it, in seconds (intermittent). */
export const WIPE_PERIOD = 3.2;
/** Time for one stroke (parked → top, or top → parked), in seconds. */
export const STROKE_TIME = 0.65;
/** How far the blades swing (radians). */
export const MAX_WIPER_ANGLE = 2.25;
export const BLADE_LENGTH = 0.62;
/** Blade pivots on the glass (m). */
export const WIPER_PIVOTS = [
  { u: -0.48, v: 0.03 },
  { u: 0.17, v: 0.03 },
] as const;

/**
 * Blade angle (radians) at `time` (s, any steady clock). Strokes ease in and out
 * (a cosine curve), so the blades never jerk; between wipes they rest parked.
 */
export function wiperAngle(time: number, running: boolean): number {
  if (!running) return 0;
  const t = mod(time, WIPE_PERIOD);
  if (t >= 2 * STROKE_TIME) return 0;
  // 0 → 1 → 0 over the two strokes.
  const x = t < STROKE_TIME ? t / STROKE_TIME : 2 - t / STROKE_TIME;
  return (MAX_WIPER_ANGLE * (1 - Math.cos(Math.PI * x))) / 2;
}

/**
 * True if a blade swinging from angle a0 to a1 passes over the point (u, v):
 * the point is within reach of a pivot, and its direction from that pivot lies
 * between the two angles.
 */
export function sweptOver(u: number, v: number, a0: number, a1: number): boolean {
  if (a0 === a1) return false;
  const lo = Math.min(a0, a1);
  const hi = Math.max(a0, a1);
  for (const pivot of WIPER_PIVOTS) {
    const du = u - pivot.u;
    const dv = v - pivot.v;
    if (du * du + dv * dv > BLADE_LENGTH * BLADE_LENGTH) continue;
    const angle = Math.atan2(dv, du);
    if (angle >= lo && angle <= hi) return true;
  }
  return false;
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;
