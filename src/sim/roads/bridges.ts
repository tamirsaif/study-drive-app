/**
 * Ramps that cross the other side of the highway are bridges. Their height rises
 * smoothly from the road at each end to BRIDGE_HEIGHT in the middle, so the car (and
 * the driver's view) rides up and over without a bump.
 */

/** Clearance over the highway (m). */
export const BRIDGE_HEIGHT = 6;
/** Length of the climb at each end (m). */
const RISE_LENGTH = 45;

/**
 * How a ramp bridge is built, shared by the simulation (so tests can check that no car
 * drives through one) and the renderer (which draws it). Meters.
 */
export const RAMP_DECK = {
  /** The deck sticks out this far past the ramp's road surface on each side. */
  ledge: 0.55,
  /** From the road surface down to the underside of the deck. */
  depth: 1.5,
  /** The low concrete wall along each edge, above the road surface. */
  wall: 1.05,
};

/**
 * Height at `d` meters along a bridge that is `length` meters long. A smoothstep at each
 * end gives zero slope where it meets the flat road, so there's no jolt.
 *
 * `peak` is the height in the middle. Bridges taller than a ramp climb for longer, so
 * the slope stays gentle however high they go.
 */
export function bridgeHeight(d: number, length: number, peak = BRIDGE_HEIGHT): number {
  const rise = peak > BRIDGE_HEIGHT ? RISE_LENGTH * (peak / BRIDGE_HEIGHT) * 1.5 : RISE_LENGTH;
  const fromEnd = Math.min(d, length - d);
  const t = Math.min(1, Math.max(0, fromEnd / Math.min(rise, length / 2)));
  return peak * t * t * (3 - 2 * t);
}

/** What a road needs to say how high it is: a bridge, with flat stretches at its ends. */
export interface Lift {
  elevated: boolean;
  length: number;
  peak: number;
  /**
   * Flat road (m) before the climb starts and after it ends. A flyover ramp stays at
   * road level while it is still beside the highway's lanes, so it never rises
   * through a car driving there.
   */
  flatStart: number;
  flatEnd: number;
}

/** Height of the road surface `d` meters along a road (0 unless it is a bridge). */
export function liftAt(road: Lift, d: number): number {
  if (!road.elevated) return 0;
  const span = road.length - road.flatStart - road.flatEnd;
  if (span <= 0) return 0;
  return bridgeHeight(d - road.flatStart, span, road.peak);
}
