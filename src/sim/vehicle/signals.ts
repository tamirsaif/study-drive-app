import { at } from '../geometry';
import type { Route } from '../routing/route';

export type TurnSignal = 'left' | 'right' | null;

/** Start signalling this many seconds (at normal pace) before a turn. */
export const SIGNAL_TIME = 5;
/** ...but never closer than this, so slow turns still get a clear signal (m). */
const SIGNAL_MIN_DISTANCE = 30;
/** Look no further than this for the next turn (m). */
const SIGNAL_MAX_DISTANCE = 250;

/**
 * Which indicator should be blinking at distance s: the direction of the next turn,
 * if it's close. "Close" is measured in normal-pace driving time rather than the
 * current speed, because the time left only ever shrinks as the car moves forward,
 * so the signal never flickers off while braking for the turn.
 *
 * It stays on while the car is in the turn, then goes off. Pulling out of a spot
 * signals left and pulling in signals right. Going straight through an intersection
 * doesn't stop the search, so the signal for a turn further on still comes on.
 */
export function turnSignalAt(route: Route, s: number): TurnSignal {
  const segments = route.segments;
  for (let i = route.indexAt(s); i < segments.length; i++) {
    const start = route.startOf(i);
    const gap = start - s;
    if (gap > SIGNAL_MAX_DISTANCE) return null;
    const seg = at(segments, i);
    if (seg.turn !== 'left' && seg.turn !== 'right') continue;
    const soon = gap <= SIGNAL_MIN_DISTANCE || route.nominalTimeBetween(s, start) <= SIGNAL_TIME;
    return soon ? seg.turn : null;
  }
  return null;
}

/** Indicators blink about 85 times a minute, like a real car (s per on+off cycle). */
export const BLINK_PERIOD = 0.7;
/** Share of each cycle the lamp is lit. */
const BLINK_ON_SHARE = 0.55;

/**
 * Whether the indicator lamp is lit at `time` (s, any steady clock). The dashboard
 * arrow uses it now, and the clicking sound will later, so they can't drift apart.
 */
export function blinkerLit(time: number): boolean {
  return mod(time, BLINK_PERIOD) < BLINK_PERIOD * BLINK_ON_SHARE;
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;
