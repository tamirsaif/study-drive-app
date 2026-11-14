/**
 * The speed controller: small pure functions the Trip uses every simulation step.
 *
 * The whole idea in one line: speed = pace × normal speed, where
 * pace = (time the rest of the route normally takes) ÷ (time actually left).
 *
 * "Normal speed" already includes slowing for turns and a gentle constant-braking stop
 * at the parking spot, so the normal time left counts all of them. If the car is on
 * schedule, both times shrink at the same rate, the pace stays constant, and both reach
 * zero together: the car stops exactly at 0:00. If it falls behind (a red light, a slow
 * turn), the pace rises a little and the catch-up is spread over everything that's left.
 */

/** Braking of the final stop (m/s²). Low, so the car rolls gently into the spot. */
export const ARRIVAL_DECEL = 0.5;
/** The trip shows as "arriving" for its last this-many seconds. */
export const ARRIVAL_TIME = 30;

/** Gentle acceleration and braking limits (m/s²), so there are no sudden moves. */
export const MAX_ACCEL = 1.5;
/** Braking for real limits: a tight turn ahead, a stop line, the end of the road. */
export const MAX_DECEL = 2.2;
/** Braking the pacing itself may ask for. Low enough that pace changes go unnoticed. */
export const PACING_DECEL = 1.3;

/** Normal pace range: from 70% to 115% of normal speed... */
export const PACE_MIN = 0.7;
export const PACE_MAX = 1.15;
/**
 * ...widened in the last minutes so a late delay can still be absorbed. Speed limits
 * and curve limits still apply on top, so this never means speeding.
 */
export const LATE_PACE_MIN = 0.5;
export const LATE_PACE_MAX = 1.4;
/** How fast the pace may drift (per second) before the last minutes. */
export const PACE_RATE = 0.02;

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * Speed of the final stop at `distanceLeft` meters from the spot: braking at a constant
 * ARRIVAL_DECEL that ends at zero exactly at the spot (v² = 2·a·d).
 */
export function stopCurveSpeed(distanceLeft: number): number {
  return Math.sqrt(2 * ARRIVAL_DECEL * Math.max(0, distanceLeft));
}

/**
 * Extra seconds the final stop adds compared with cruising the same stretch at
 * `cruise`: braking from v to 0 at a takes v/a seconds over v²/(2a) meters, which
 * would take v/(2a) seconds at cruise speed, so the stop costs v/(2a) extra.
 */
export function stopExtraTime(cruise: number): number {
  return cruise / (2 * ARRIVAL_DECEL);
}

/** Pace needed: normal time left divided by actual time left. */
export function neededPace(nominalTimeLeft: number, timeLeft: number): number {
  if (timeLeft <= 0) return Infinity;
  return nominalTimeLeft / timeLeft;
}

/**
 * The fastest speed now that still lets the car slow to `speedThere` within `distance`
 * using comfortable braking. Used to slow down early for turns and stops.
 */
export function brakingCap(speedThere: number, distance: number, brake: number): number {
  return Math.sqrt(speedThere * speedThere + 2 * brake * Math.max(0, distance));
}

/**
 * The next speed. The pacing's wish (`soft`) is followed with very gentle braking;
 * real limits (`hard`) may brake harder, up to MAX_DECEL.
 */
export function nextSpeed(speed: number, soft: number, hard: number, dt: number): number {
  const paced = clamp(soft, speed - PACING_DECEL * dt, speed + MAX_ACCEL * dt);
  return Math.max(Math.min(paced, hard), speed - MAX_DECEL * dt);
}
