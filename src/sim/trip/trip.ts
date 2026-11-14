import type { City } from '../city/generateCity';
import { at } from '../geometry';
import {
  ARRIVAL_TIME,
  brakingCap,
  clamp,
  LATE_PACE_MAX,
  LATE_PACE_MIN,
  neededPace,
  nextSpeed,
  PACE_MAX,
  PACE_MIN,
  PACE_RATE,
  stopCurveSpeed,
  stopExtraTime,
} from '../pacing/controller';
import { PROFILES } from '../roads/profiles';
import type { ParkingSpot } from '../roads/types';
import { createRng, type Seed } from '../rng';
import { RoutePlanner } from '../routing/planner';
import type { RoutePreference } from '../routing/randomWalk';
import { PULL_LENGTH, type Route } from '../routing/route';
import { COMFORT_BRAKE, CRUISE_SHARE, PLANNING_BRAKE } from '../routing/speeds';

/** The simulation always advances in steps of exactly this many seconds. */
export const STEP = 0.2;
/** While wandering, keep this much route (normal-pace seconds) planned ahead of the car. */
export const LOOKAHEAD_TIME = 150;
/** Commit to a parking spot once this much time is left. */
export const COMMIT_TIME = 300;
/** No route changes after this much time is left, so the arrival looks smooth. */
export const REPLAN_DEADLINE = 100;
/** "The last minutes": the pace may vary more, and isn't eased. */
const LATE_TIME = 120;
const REPLAN_COOLDOWN = 15;
/**
 * Re-plan if the pace needed drifts outside this range. The upper bound sits about
 * halfway between PLAN_PACE and 1, so a delay that eats half the slack gets the
 * slack restored while route changes are still allowed.
 */
const REPLAN_LOW = 0.7;
const REPLAN_HIGH = 0.92;
/** Plan final legs at 85% of normal speed, leaving room to catch up after delays. */
const PLAN_PACE = 0.85;
/** How far ahead to look for upcoming slow stretches. */
const LOOK_AHEAD_DISTANCE = 200;
/** A route change must start at least this far ahead of the car. */
const MIN_CHANGE_DISTANCE = 40;
/** Braking for stop lines (m/s²); stepping overshoots it slightly, so it sits below MAX_DECEL. */
const STOP_BRAKE = 1.4;
/** The final stop can only affect the last stretch this long (fast roads, gentle braking). */
const STOP_CURVE_RANGE = 700;
export const MIN_TRIP_SECONDS = 60;
/** Comfort stats ignore speeds below this (m/s). */
const COMFORT_MIN_SPEED = 1;

export type TripPhase = 'cruising' | 'finalLeg' | 'arriving' | 'parked';

/** A forced stop, like a red light: at `at` seconds, the car must stop and wait. */
export interface Delay {
  at: number;
  duration: number;
}

export interface TripOptions {
  city: City;
  /** Trip length in seconds. */
  duration: number;
  preference: RoutePreference;
  seed: Seed;
  delays?: readonly Delay[];
}

export interface TripStats {
  /** Hardest acceleration and braking above walking pace (m/s²). */
  maxAccel: number;
  maxDecel: number;
  /** Largest amount (m/s) the car ever went over the local hard speed cap. */
  maxOverspeed: number;
  replans: number;
  delaysServed: number;
}

interface ActiveStop {
  /** Route distance of the stop line. */
  s: number;
  holdFor: number;
  waitingSince: number | null;
}

/** Normal-pace seconds from points near the end of the route to the end. */
interface StopCurveTable {
  version: number;
  /** Route distance where the table starts. */
  start: number;
  /** seconds[k] = normal time from (route end − k meters) to the end. */
  seconds: Float64Array;
}

/**
 * One trip: the route planner, the speed controller and the car's motion tied together.
 *
 * The car's state is just (time, distance along route, speed). `advanceTo(t)` moves the
 * simulation forward in fixed STEP-second steps up to trip time t. Because the steps are
 * fixed, the result is the same at 30 fps, 144 fps, or after a hidden tab wakes up and
 * catches up thousands of steps at once.
 */
export class Trip {
  readonly duration: number;
  readonly planner: RoutePlanner;
  readonly startSpot: ParkingSpot;
  readonly stats: TripStats = {
    maxAccel: 0,
    maxDecel: 0,
    maxOverspeed: 0,
    replans: 0,
    delaysServed: 0,
  };

  phase: TripPhase = 'cruising';
  /** Simulated trip time, always a multiple of STEP. */
  time = 0;
  /** Distance along the route (m). */
  distance = 0;
  /** Speed (m/s). */
  speed = 0;
  /** Current pace (1 = normal speed). */
  pace = 1;
  spot: ParkingSpot | null = null;
  arrivalTime: number | null = null;

  private previousDistance = 0;
  private lastReplan = -Infinity;
  private readonly pendingDelays: Delay[];
  private stop: ActiveStop | null = null;
  private stopCurve: StopCurveTable | null = null;

  constructor(options: TripOptions) {
    if (options.duration < MIN_TRIP_SECONDS) throw new Error('Trips must be at least a minute');
    this.duration = options.duration;
    const rng = createRng(options.seed);
    this.planner = new RoutePlanner(options.city, options.preference, rng.fork('route'));
    this.startSpot = this.planner.startFromRandomSpot();
    this.pendingDelays = [...(options.delays ?? [])].sort((a, b) => a.at - b.at);
  }

  get route(): Route {
    return this.planner.route;
  }

  get timeLeft(): number {
    return this.duration - this.time;
  }

  /** Runs whole steps up to trip time `elapsed` (seconds). */
  advanceTo(elapsed: number): void {
    while (this.phase !== 'parked' && this.time + STEP <= elapsed + 1e-9) this.step();
  }

  /** Distance to draw the car at, smoothly between the last two steps. */
  displayDistance(elapsed: number): number {
    if (this.phase === 'parked') return this.distance;
    // The simulation is always at or just before `elapsed`, so the next step isn't known
    // yet. Drawing one step (0.2 s) in the past lets us blend between two known steps,
    // which is the standard fixed-timestep trick: smooth motion at any frame rate.
    const alpha = clamp((elapsed - this.time) / STEP, 0, 1);
    return this.previousDistance + (this.distance - this.previousDistance) * alpha;
  }

  /** Normal-pace seconds from the car to the parking spot, including the final stop. */
  nominalTimeLeft(): number {
    const table = this.stopCurveTable();
    const end = this.route.length;
    if (this.distance <= table.start) {
      return this.route.nominalTimeBetween(this.distance, table.start) + lastOf(table.seconds);
    }
    const k = end - this.distance;
    const i = Math.floor(k);
    const a = table.seconds[i] ?? 0;
    const b = table.seconds[i + 1] ?? a;
    return a + (b - a) * (k - i);
  }

  private step(): void {
    this.updateDelays();
    this.updateRoute();
    if (this.phase === 'finalLeg' && this.timeLeft <= ARRIVAL_TIME) this.phase = 'arriving';

    const next = nextSpeed(this.speed, this.targetSpeed(), this.speedCaps(), STEP);
    const accel = (next - this.speed) / STEP;
    // Below walking pace a 0.2 s step settles the last few cm/s at once; that isn't a
    // felt jolt, so comfort is only measured above it.
    if (this.speed > COMFORT_MIN_SPEED) {
      this.stats.maxAccel = Math.max(this.stats.maxAccel, accel);
      this.stats.maxDecel = Math.max(this.stats.maxDecel, -accel);
    }
    const seg = at(this.route.segments, this.route.indexAt(this.distance));
    this.stats.maxOverspeed = Math.max(this.stats.maxOverspeed, next - seg.max);

    this.previousDistance = this.distance;
    let moved = this.distance + ((this.speed + next) / 2) * STEP;
    if (this.stop) moved = Math.min(moved, this.stop.s);
    this.distance = Math.min(moved, this.route.length);
    this.speed = next;
    this.time += STEP;

    if (this.phase !== 'cruising' && this.route.length - this.distance < 0.01) {
      this.distance = this.route.length;
      this.speed = 0;
      this.phase = 'parked';
      this.arrivalTime = this.time;
    }
  }

  /** Keeps the route long enough, commits to a spot in time, and re-plans if needed. */
  private updateRoute(): void {
    if (this.phase === 'cruising') {
      if (this.timeLeft <= COMMIT_TIME) {
        this.planFinalLeg();
        this.phase = 'finalLeg';
      } else {
        this.planner.extendAhead(this.distance, LOOKAHEAD_TIME);
      }
      return;
    }
    if (
      this.phase === 'finalLeg' &&
      this.timeLeft > REPLAN_DEADLINE &&
      this.stop === null &&
      this.time - this.lastReplan >= REPLAN_COOLDOWN
    ) {
      const pace = neededPace(this.nominalTimeLeft(), this.timeLeft);
      if (pace < REPLAN_LOW || pace > REPLAN_HIGH) {
        if (this.planFinalLeg()) this.stats.replans++;
      }
    }
  }

  /**
   * (Re)plans the end of the trip: keeps the route up to a road far enough ahead to
   * change smoothly, then asks the planner for a spot whose normal driving time makes
   * the pace come out at PLAN_PACE.
   */
  private planFinalLeg(): boolean {
    const safe = Math.max(
      MIN_CHANGE_DISTANCE,
      (this.speed * this.speed) / (2 * PLANNING_BRAKE) + 25,
    );
    if (!this.planner.cutBackTo(this.distance, safe)) return false;
    this.lastReplan = this.time;
    const wanted = PLAN_PACE * this.timeLeft;
    const kept = this.route.nominalTimeBetween(this.distance, this.route.length);
    // The planner prices spots at cruise speed; the final stop on a local street adds more.
    const finalStop = stopExtraTime(PROFILES.local.speedLimit * CRUISE_SHARE);
    this.spot = this.planner.planFinalLeg(wanted - kept - finalStop, this.startSpot.id);
    return true;
  }

  /** The speed the pacing wants right now (followed gently, see nextSpeed). */
  private targetSpeed(): number {
    const seg = at(this.route.segments, this.route.indexAt(this.distance));
    let target: number;
    if (this.phase === 'cruising') {
      this.pace = 1;
      target = seg.cruise;
    } else {
      const late = this.timeLeft <= LATE_TIME;
      const wanted = clamp(
        neededPace(this.nominalTimeLeft(), this.timeLeft),
        late ? LATE_PACE_MIN : PACE_MIN,
        late ? LATE_PACE_MAX : PACE_MAX,
      );
      // Early on, ease the pace so commits and re-plans are never felt. In the last
      // minutes follow it directly: that is what makes the arrival land exactly on time.
      this.pace = late
        ? wanted
        : clamp(wanted, this.pace - PACE_RATE * STEP, this.pace + PACE_RATE * STEP);
      target = this.pace * Math.min(seg.cruise, stopCurveSpeed(this.route.length - this.distance));
    }
    // In every phase, ease off early for slower stretches ahead (turns) with
    // comfortable braking, so the firmer safety-net limit never has to step in.
    const route = this.route;
    for (let j = route.indexAt(this.distance) + 1; j < route.segments.length; j++) {
      const gap = route.startOf(j) - this.distance;
      if (gap > LOOK_AHEAD_DISTANCE) break;
      const there = this.pace * at(route.segments, j).cruise;
      target = Math.min(target, brakingCap(there, gap, COMFORT_BRAKE));
    }
    return target;
  }

  /**
   * Hard upper limits on speed: the local hard cap, braking early for slower stretches
   * ahead, the end of the route, and any stop line.
   */
  private speedCaps(): number {
    const route = this.route;
    const i = route.indexAt(this.distance);
    let cap = at(route.segments, i).max;
    for (let j = i + 1; j < route.segments.length; j++) {
      const gap = route.startOf(j) - this.distance;
      if (gap > LOOK_AHEAD_DISTANCE) break;
      cap = Math.min(cap, brakingCap(at(route.segments, j).max, gap, PLANNING_BRAKE));
    }
    if (this.phase !== 'cruising') {
      cap = Math.min(cap, brakingCap(0, route.length - this.distance, PLANNING_BRAKE));
    }
    if (this.stop) {
      cap = Math.min(cap, brakingCap(0, this.stop.s - this.distance - 0.5, STOP_BRAKE));
    }
    return cap;
  }

  /**
   * Normal-pace time over the last stretch of the route, meter by meter, where the
   * gentle final stop is slower than normal driving. Rebuilt only when the route changes.
   */
  private stopCurveTable(): StopCurveTable {
    const route = this.route;
    if (this.stopCurve?.version === route.version) return this.stopCurve;
    const end = route.length;
    const meters = Math.floor(Math.min(STOP_CURVE_RANGE, end));
    const seconds = new Float64Array(meters + 1);
    for (let k = 1; k <= meters; k++) {
      const s = end - k + 0.5;
      const seg = at(route.segments, route.indexAt(s));
      const normal = seg.time > 0 ? seg.length / seg.time : seg.cruise;
      seconds[k] = (seconds[k - 1] as number) + 1 / Math.min(normal, stopCurveSpeed(k - 0.5));
    }
    this.stopCurve = { version: route.version, start: end - meters, seconds };
    return this.stopCurve;
  }

  /** Starts due delays as stop lines ahead of the car, and releases served ones. */
  private updateDelays(): void {
    if (this.stop) {
      const atLine = this.stop.s - this.distance < 1 && this.speed < 0.1;
      if (atLine && this.stop.waitingSince === null) this.stop.waitingSince = this.time;
      if (
        this.stop.waitingSince !== null &&
        this.time - this.stop.waitingSince >= this.stop.holdFor
      ) {
        this.stop = null;
        this.stats.delaysServed++;
      }
      return;
    }
    const next = this.pendingDelays[0];
    if (!next || next.at > this.time) return;
    this.pendingDelays.shift();
    const line = this.distance + Math.max(30, (this.speed * this.speed) / (2 * STOP_BRAKE) + 15);
    // A stop past the parking spot would never be reached; skip it.
    if (line < this.route.length - PULL_LENGTH) {
      this.stop = { s: line, holdFor: next.duration, waitingSince: null };
    }
  }
}

const lastOf = (values: Float64Array): number => values[values.length - 1] ?? 0;
