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
