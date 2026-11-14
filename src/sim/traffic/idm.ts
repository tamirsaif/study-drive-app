/**
 * The Intelligent Driver Model (IDM), a standard car-following model from traffic
 * research (Treiber, Hennecke & Helbing, 2000).
 *
 * A driver's acceleration has two parts:
 *   - free road: speed up towards the speed you'd like, easing off as you get close;
 *   - interaction: brake when the gap to the car ahead is smaller than the gap you'd
 *     like, which grows with your speed and with how fast you're closing in.
 *
 *   a = maxAccel · [1 − (v / v0)⁴ − (s* / s)²]
 *   s* = minGap + v·headway + v·Δv / (2·√(maxAccel·comfortDecel))
 *
 * The model is smooth, never crashes in normal conditions, and makes queues form and
 * dissolve at lights the way real ones do.
 */

export interface IdmParams {
  /** Comfortable acceleration (m/s²). */
  maxAccel: number;
  /** Comfortable braking (m/s²). */
  comfortDecel: number;
  /** Time gap to keep to the car ahead (s). */
  headway: number;
  /** Bumper-to-bumper gap when standing in a queue (m). */
  minGap: number;
}

/** How sharply drivers ease off as they reach their preferred speed. */
const EXPONENT = 4;

/** The gap (m) a driver at speed v wants, closing in on the car ahead at dv m/s. */
export function desiredGap(v: number, dv: number, p: IdmParams): number {
  const dynamic = v * p.headway + (v * dv) / (2 * Math.sqrt(p.maxAccel * p.comfortDecel));
  return p.minGap + Math.max(0, dynamic);
}

/** Braking term only: −maxAccel · (s* ÷ s)². Zero when there is nobody ahead. */
export function interactionAccel(
  v: number,
  gap: number,
  leaderSpeed: number,
  p: IdmParams,
): number {
  if (gap === Infinity) return 0;
  const ratio = desiredGap(v, v - leaderSpeed, p) / Math.max(gap, 0.1);
  return -p.maxAccel * ratio * ratio;
}

/** Full IDM acceleration for preferred speed v0 and a leader `gap` meters ahead. */
export function idmAccel(
  v: number,
  v0: number,
  gap: number,
  leaderSpeed: number,
  p: IdmParams,
): number {
  const free = v0 > 0.01 ? p.maxAccel * (1 - (v / v0) ** EXPONENT) : -p.comfortDecel;
  return free + interactionAccel(v, gap, leaderSpeed, p);
}

/**
 * IDM's following rule on its own, for the player's car. The pacing controller already
 * decides how fast the player wants to go (IDM's free-road part); this adds IDM's
 * braking for the car ahead: it allows full acceleration with a big gap and asks for
 * braking once the gap is smaller than the desired one.
 */
export function followingAccel(v: number, gap: number, leaderSpeed: number, p: IdmParams): number {
  return p.maxAccel + interactionAccel(v, gap, leaderSpeed, p);
}
