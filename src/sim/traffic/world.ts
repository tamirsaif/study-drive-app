import type { City } from '../city/generateCity';
import { at, distance, type Vec2 } from '../geometry';
import { brakingCap } from '../pacing/controller';
import { PedestrianWorld, type CrossingGate } from '../pedestrians/walkers';
import type { Crossing } from '../pedestrians/network';
import type { RoadType } from '../roads/types';
import type { Rng } from '../rng';
import { PULL_LENGTH, type Route } from '../routing/route';
import { speedsFor, type SpeedTable } from '../routing/speeds';
import { desiredGap, idmAccel, type IdmParams } from './idm';
import { junctionsFor, type JunctionTable } from './junctions';
import { TRAFFIC_CONFIG, type TrafficConfig, type TrafficLevel } from './levels';
import { Signal, signalPlansFor } from './signals';
import { CAR_LENGTH, tracksFor, type TrackPose, type TrackTable } from './tracks';

/**
 * All traffic around the player: the traffic lights, a pool of AI cars, and the
 * reservation system that decides who may drive through each intersection.
 *
 * How one simulation step works:
 *   1. Lights advance (and, in the final minutes, turn green for the player).
 *   2. A snapshot is taken of every car's position: who is on which track, in order.
 *   3. The player decides about the next intersection, then every AI car does the
 *      same and drives: follow the car ahead (IDM), slow for turns, stop at the line
 *      if it may not go yet.
 *   4. The player is told what's ahead of it: a stop line and/or a car to follow.
 *   5. Once a second, far-away cars are recycled and new ones spawned out of sight.
 *
 * Everything runs in the same fixed steps as the trip, from the trip's seeded RNG,
 * so the same seed and settings always give the same traffic.
 */

export interface PlayerInput {
  route: Route;
  distance: number;
  speed: number;
  /** The final minutes: lights stay green for the player and other cars give way. */
  urgent: boolean;
  /** From a little before the final minutes: people mustn't start across the player's
   * next turns, and its next light starts turning green, so neither a crossing nor a
   * red light begun just before can still hold the car up once they begin. */
  soonUrgent?: boolean;
}

export interface PlayerTraffic {
  /** Route distance the player must stop at (red light, giving way), or null. */
  stopAt: number | null;
  /** Bumper-to-bumper gap to the car ahead along the route (m), Infinity if none. */
  leaderGap: number;
  leaderSpeed: number;
}

export interface AiCar {
  readonly id: number;
  active: boolean;
  track: number;
  /** Meters along the track (the car's centre). */
  u: number;
  /** Speed (m/s). */
  v: number;
  accel: number;
  /** On a lane: the lane the car finishes the edge in (differs while changing lanes). */
  exitLane: number;
  /** The turn the car will take at the end of this lane, −1 if none (a dead end). */
  next: number;
  /** The movement this car has a reservation for, −1 if none. */
  held: number;
  /** Preferred speed as a share of each road's normal cruise speed. */
  speedShare: number;
  /** A roll in [0, 1) that fixes the car type and paint (see vehicles/catalog.ts). */
  style: number;
  /** Seconds spent standing still, for the stuck-car watchdog. */
  still: number;
  /** In the final minutes: this car drives ahead of the player on its route. */
  escort: boolean;
  /** Where the car was one step ago, for smooth drawing between steps. */
  prevTrack: number;
  prevU: number;
  prevExitLane: number;
}

/** Driver model shared by all AI cars; only the time gap depends on the level. */
const AI_ACCEL = 1.2;
const AI_COMFORT_DECEL = 1.6;
const AI_MIN_GAP = 2.5;
/** AI braking never exceeds this, even in a surprise. */
export const AI_MAX_DECEL = 3.5;
/** Where cars stop before the end of their lane: centre this far back (m). */
const STOP_BACK = CAR_LENGTH / 2 + 0.5;
/** Cars don't start toward a crossing people want to use if they'd arrive this soon (s). */
const PEDESTRIAN_GAP = 7;
/** Decisions about an intersection are made this far out, beyond braking distance (m). */
const DECISION_EXTRA = 12;
/**
 * The player decides early, as if braking at only this rate (m/s²), so the answer is
 * known before its gentle braking for a stop line would ever start.
 */
const PLAYER_DECISION_BRAKE = 1;
/** The player stops for a yellow light only if this gentle braking (m/s²) is enough. */
const PLAYER_YELLOW_BRAKE = 1.2;
/** Cars this close to an intersection count as "approaching" it (m). */
const APPROACH_RANGE = 80;
/** Give-way gaps (s): crossing in front of a car with priority, or merging ahead of it. */
const CROSS_GAP_TIME = 4.5;
const MERGE_GAP_TIME = 3.5;
/** A turn may only start if the lane it leads into has this much room (m). */
const EXIT_ROOM = CAR_LENGTH + 2;
/**
 * Lane changes happen in the middle half of an edge (see edgeSegment). A car changing
 * lanes is in its old lane before LANE_SWITCH_END and in its new lane after
 * LANE_SWITCH_START, measured as a share of the edge.
 */
const LANE_SWITCH_START = 0.25;
const LANE_SWITCH_END = 0.75;
/** Following looks this far ahead (m). */
const LOOK_AHEAD = 150;

/** Spawning and recycling around the player (m). */
const SPAWN_MIN = 260;
const SPAWN_MAX = 460;
/** Where the player is looking, cars only appear (or vanish) further away. */
const SPAWN_AHEAD_MIN = 420;
const DESPAWN = 500;
export const DESPAWN_AHEAD = 650;
/** The first fill at the start of a trip may place cars closer, but not on top of you. */
const INITIAL_MIN = 60;
/** "In front of the player" means within this angle of its heading. */
const VIEW_HALF_ANGLE = Math.PI / 4;
const MANAGE_INTERVAL = 1;
const SPAWNS_PER_TICK = 4;
const SPAWN_TRIES = 30;
/** A car standing still this long out of sight is recycled, so a jam can't last. */
const STUCK_TIME = 45;
const STUCK_MIN_DISTANCE = 150;
/** No spawning closer than this to another car on the same lane (m). */
const SPAWN_CLEARANCE = 25;

/** The final-minutes rules look this far along the player's route. */
const ESCORT_RANGE = 400;
/** Lights the player reaches within this many normal-pace seconds are held green. */
const PREEMPT_LEAD = 25;
/** The player claims its next turns this far ahead (s at its speed, at least 100 m). */
const CLAIM_TIME = 20;
const CLAIM_MIN = 100;

/** How much AI drivers like each kind of road when picking a turn. */
const ROAD_TASTE: Record<RoadType, number> = { local: 1, arterial: 1.3, highway: 0.8, ramp: 0.6 };
const STRAIGHT_TASTE = 1.6;

/** One upcoming turn on the player's route. */
interface PlayerTurn {
  movement: number;
  /** Route distance where the turn starts and ends. */
  start: number;
  end: number;
}

export class TrafficWorld implements CrossingGate {
  readonly level: TrafficLevel;
  /** People on the sidewalks and crossings, or null when there are none. */
  readonly people: PedestrianWorld | null;
  readonly cars: AiCar[] = [];
  readonly signals: Signal[] = [];
  readonly config: TrafficConfig;
  readonly tracks: TrackTable;
  /** Simulated time (s). */
  time = 0;

  private readonly city: City;
  private readonly rng: Rng;
  private readonly speeds: SpeedTable;
  private readonly junctions: JunctionTable;
  private readonly signalAt = new Map<number, Signal>();
  private readonly idm: IdmParams;

  /** Reservations per movement. */
  private readonly holders: Int32Array;
  /** Soonest arrival (s) of a car allowed to go, per movement, this step. */
  private readonly eta: Float64Array;
  private readonly etaTouched: number[] = [];
  /** Snapshot: entity ids on each track, sorted by position. Player = cars.length. */
  private readonly occ: (number[] | undefined)[];
  private readonly occTouched: number[] = [];
  private readonly entU: Float64Array;
  private readonly entV: Float64Array;
  /** Entity has a reservation for the turn at the end of its lane. */
  private readonly entGranted: Uint8Array;
  private readonly playerId: number;
  /**
   * While the player is about to change lanes, a stand-in for it in the new lane at the
   * point where it will move over, so cars in that lane leave it room in time.
   */
  private readonly ghostId: number;
  /** The player's own position on the lane its ghost stands in (−Infinity if no ghost). */
  private ghostOwnerU = -Infinity;

  /** Lane tracks weighted by length, for picking spawn points. */
  private readonly spawnTracks: number[] = [];
  private readonly spawnCumulative: Float64Array;

  /** Movements the player holds a reservation for. */
  private readonly playerHeld = new Set<number>();
  private playerTurns: PlayerTurn[] = [];
  private urgent = false;
  /** Final minutes: tracks along the player's route ahead, and its claimed turns. */
  private readonly aheadTracks = new Set<number>();
  private readonly claimed = new Set<number>();
  /** The player's next turns that people may not start across (see guardCrossings). */
  private readonly guarded = new Set<number>();
  /** Lights being turned green early for the player: node → the group asked for. */
  private readonly preempted = new Map<number, 0 | 1>();
  private nextManage = 0;
  private filled = false;
  private suspended = false;

  /**
   * @param pedestrians how busy the sidewalks are (1 = a normal day, 0 = nobody).
   */
  constructor(city: City, level: TrafficLevel, rng: Rng, pedestrians = 0) {
    this.city = city;
    this.level = level;
    this.rng = rng;
    this.config = TRAFFIC_CONFIG[level];
    this.speeds = speedsFor(city);
    this.junctions = junctionsFor(city);
    this.tracks = tracksFor(city);
    this.idm = {
      maxAccel: AI_ACCEL,
      comfortDecel: AI_COMFORT_DECEL,
      headway: this.config.headway,
      minGap: AI_MIN_GAP,
    };
    for (const plan of signalPlansFor(city)) {
      const signal = new Signal(plan, 0);
      this.signals.push(signal);
      this.signalAt.set(plan.node, signal);
    }

    const movements = city.graph.movements.length;
    this.holders = new Int32Array(movements);
    this.eta = new Float64Array(movements).fill(Infinity);
    this.occ = new Array<number[] | undefined>(this.tracks.tracks.length);
    const n = this.config.cars;
    this.playerId = n;
    this.ghostId = n + 1;
    this.entU = new Float64Array(n + 2);
    this.entV = new Float64Array(n + 2);
    this.entGranted = new Uint8Array(n + 2);
    for (let id = 0; id < n; id++) this.cars.push(newCar(id));

    let total = 0;
    const cumulative: number[] = [];
    for (const t of this.tracks.tracks) {
      if (t.kind !== 'lane' || t.length < 40) continue;
      total += t.length;
      this.spawnTracks.push(t.id);
      cumulative.push(total);
    }
    this.spawnCumulative = Float64Array.from(cumulative);
    // Its own random stream: people never change what the cars do by themselves.
    this.people =
      pedestrians > 0 ? new PedestrianWorld(city, pedestrians, rng.fork('people')) : null;
  }

  get activeCount(): number {
    let n = 0;
    for (const c of this.cars) if (c.active) n++;
    return n;
  }

  /**
   * Takes all AI cars off the road while the trip catches up after a hidden tab, so a
   * long catch-up stays cheap. Lights keep running. When resumed, the pool refills
   * around the player as at the start of a trip.
   */
  setCarsSuspended(suspended: boolean): void {
    if (suspended === this.suspended) return;
    this.suspended = suspended;
    this.people?.setSuspended(suspended);
    if (suspended) {
      for (const car of this.cars) if (car.active) this.recycle(car);
    } else {
      this.filled = false;
      this.nextManage = this.time;
    }
  }

  /** The light at a node, if it has one. */
  signalOf(node: number): Signal | undefined {
    return this.signalAt.get(node);
  }

  /** Smooth pose between the last two steps (alpha 0 = one step ago, 1 = now). */
  carPose(car: AiCar, alpha: number): TrackPose {
    const now = this.tracks.pose(car.track, car.u, car.exitLane);
    if (alpha >= 1 || (car.prevTrack === car.track && car.prevU === car.u)) return now;
    const before = this.tracks.pose(car.prevTrack, car.prevU, car.prevExitLane);
    const k = Math.max(0, alpha);
    let turn = now.heading - before.heading;
    if (turn > Math.PI) turn -= 2 * Math.PI;
    if (turn < -Math.PI) turn += 2 * Math.PI;
    return {
      pos: {
        x: before.pos.x + (now.pos.x - before.pos.x) * k,
        y: before.pos.y + (now.pos.y - before.pos.y) * k,
      },
      heading: before.heading + turn * k,
      height: before.height + (now.height - before.height) * k,
      pitch: before.pitch + (now.pitch - before.pitch) * k,
      steer: before.steer + (now.steer - before.steer) * k,
    };
  }

  /** Advances all traffic by dt seconds and says what the player has to react to. */
  step(dt: number, player: PlayerInput): PlayerTraffic {
    this.urgent = player.urgent;
    this.updatePlayerTurns(player);
    for (const s of this.signals) s.step(dt);
    this.snapshot(player);
    if (this.people) {
      const { pos, heading } = player.route.sample(player.distance);
      this.people.step(dt, pos, heading, this);
    }
    this.playerDecide(player);
    for (const car of this.cars) {
      car.prevTrack = car.track;
      car.prevU = car.u;
      car.prevExitLane = car.exitLane;
      if (car.active) this.drive(car, dt);
    }
    const result = this.playerAhead(player);
    this.time += dt;
    if (this.time >= this.nextManage) {
      this.nextManage = this.time + MANAGE_INTERVAL;
      this.manage(player);
    }
    return result;
  }

  // ---------------------------------------------------------------------------------
  // The player

  /**
   * The turns on the player's route ahead, the lights to hold green for it and, in the
   * final minutes, the stretch of road other cars must keep clear.
   */
  private updatePlayerTurns(player: PlayerInput): void {
    const { route, distance: d, speed } = player;
    const turns: PlayerTurn[] = [];
    const ahead = this.aheadTracks;
    const claimed = this.claimed;
    ahead.clear();
    claimed.clear();
    this.guarded.clear();
    this.preempted.clear();
    const claimRange = Math.max(CLAIM_MIN, speed * CLAIM_TIME);
    const range = Math.max(LOOK_AHEAD, player.urgent ? ESCORT_RANGE : 0);
    for (let i = route.indexAt(d); i < route.segments.length; i++) {
      const start = route.startOf(i);
      if (start - d > Math.max(range, 600)) break;
      const seg = at(route.segments, i);
      const end = start + seg.length;
      if (seg.kind === 'movement') {
        turns.push({ movement: seg.ref, start, end });
        if (player.urgent && start - d <= claimRange) claimed.add(seg.ref);
        const guarding = player.urgent || player.soonUrgent === true;
        if (guarding && start - d <= claimRange) {
          this.guarded.add(seg.ref);
        }
        const signal = this.signalAt.get(at(this.city.graph.movements, seg.ref).node);
        if (signal && guarding && end > d && route.nominalTimeBetween(d, start) <= PREEMPT_LEAD) {
          const group = signal.groupOf(at(this.city.graph.movements, seg.ref).fromEdge);
          if (group !== -1) {
            this.preempted.set(signal.plan.node, group);
            // Never cut short the red that people already on a zebra are relying on:
            // wait until they're across (cars wait for them anyway).
            if (!this.peopleCrossingInto(signal, group)) signal.request(group);
          }
        }
        if (player.urgent && start - d <= ESCORT_RANGE)
          ahead.add(this.tracks.movementTrack(seg.ref));
      } else if (seg.kind === 'edge' && player.urgent && start - d <= ESCORT_RANGE) {
        ahead.add(this.tracks.laneTrack(seg.ref, seg.entryLane));
        ahead.add(this.tracks.laneTrack(seg.ref, seg.exitLane ?? seg.entryLane));
      }
    }
    this.playerTurns = turns;
    // Drop reservations for turns that are behind the player now, or no longer planned.
    for (const mid of this.playerHeld) {
      if (!turns.some((t) => t.movement === mid && t.end > d)) {
        this.playerHeld.delete(mid); // deleting the current item while iterating is safe
        this.release(mid);
      }
    }
  }

  /** Where the player is on the tracks: up to two tracks (while changing lanes) and u. */
  private playerOnTracks(
    player: PlayerInput,
  ): { tracks: number[]; u: number; ghost?: { track: number; u: number } } | null {
    const { route, distance: d } = player;
    const i = route.indexAt(d);
    const seg = at(route.segments, i);
    const local = d - route.startOf(i);
    if (seg.kind === 'edge') {
      const u = seg.from + (local * (seg.to - seg.from)) / Math.max(seg.length, 1e-6);
      const a = this.tracks.laneTrack(seg.ref, seg.entryLane);
      const b = this.tracks.laneTrack(seg.ref, seg.exitLane ?? seg.entryLane);
      if (a === b) return { tracks: [a], u };
      const length = this.tracks.get(a).length;
      const tracks: number[] = [];
      if (u < LANE_SWITCH_END * length) tracks.push(a);
      if (u > LANE_SWITCH_START * length) tracks.push(b);
      else return { tracks, u, ghost: { track: b, u: LANE_SWITCH_START * length } };
      return { tracks, u };
    }
    if (seg.kind === 'movement') return { tracks: [this.tracks.movementTrack(seg.ref)], u: local };
    // Pulling out of or into a parking spot: only counts once it's half in the lane.
    const spot = at(this.city.parking, seg.ref);
    const share = local / Math.max(seg.length, 1e-6);
    const lane = this.tracks.laneTrack(spot.edgeId, 0);
    if (seg.kind === 'pullOut' && share > 0.5) {
      return { tracks: [lane], u: spot.offset + PULL_LENGTH * share };
    }
    if (seg.kind === 'pullIn' && spot.approach) {
      // Turning into a lot: still in the lane for the first few meters of the driveway turn.
      return seg.turn === 'right' && local < PULL_LENGTH / 2
        ? { tracks: [lane], u: spot.offset + local }
        : null;
    }
    if (seg.kind === 'pullIn' && share < 0.5) {
      return { tracks: [lane], u: spot.offset - PULL_LENGTH * (1 - share) };
    }
    return null;
  }

  /** The player asks for its next turn once close enough, like every other car. */
  private playerDecide(player: PlayerInput): void {
    const { distance: d, speed } = player;
    // A light turned yellow after the player booked its turn: stop if it can.
    for (const t of this.playerTurns) {
      if (t.start <= d || !this.playerHeld.has(t.movement)) continue;
      const canStop = (speed * speed) / (2 * PLAYER_YELLOW_BRAKE) < t.start - d - STOP_BACK - 1;
      if (canStop && !this.lightIsGreen(t.movement)) {
        this.playerHeld.delete(t.movement);
        this.release(t.movement);
      }
    }
    const turn = this.playerTurns.find((t) => t.end > d && !this.playerHeld.has(t.movement));
    if (!turn) return;
    const toEnd = turn.start - d;
    // Already on the turn (the start of a trip, or a replan): it simply has it.
    const mayAsk = toEnd <= 0 || toEnd <= decisionDistance(speed, PLAYER_DECISION_BRAKE);
    if (!mayAsk) return;
    if (toEnd <= 0 || this.canEnter(turn.movement, speed, toEnd, true, player.urgent)) {
      this.playerHeld.add(turn.movement);
      this.holders[turn.movement] = (this.holders[turn.movement] ?? 0) + 1;
    }
  }

  /** What the player must react to: the first turn it may not take, and the car ahead. */
  private playerAhead(player: PlayerInput): PlayerTraffic {
    const { route, distance: d } = player;
    let stopAt: number | null = null;
    // The first turn ahead the player hasn't got yet: it must be able to stop before it.
    // Only once the player has asked and been told no; further turns aren't decided yet.
    const blocked = this.playerTurns.find((t) => t.end > d && !this.playerHeld.has(t.movement));
    if (blocked && blocked.start - d <= decisionDistance(player.speed, PLAYER_DECISION_BRAKE)) {
      stopAt = blocked.start - STOP_BACK;
    }

    let gap = Infinity;
    let leaderSpeed = 0;
    const consider = (s: number, v: number): void => {
      const g = s - d - CAR_LENGTH;
      if (g < gap) {
        gap = g;
        leaderSpeed = v;
      }
    };
    const me = this.playerId;
    for (let i = route.indexAt(d); i < route.segments.length; i++) {
      const start = route.startOf(i);
      if (start - d > LOOK_AHEAD || start - d > gap) break;
      const seg = at(route.segments, i);
      if (seg.kind === 'edge') {
        const scale = seg.length / Math.max(seg.to - seg.from, 1e-6);
        const changing = seg.exitLane !== null && seg.exitLane !== seg.entryLane;
        const edgeLength = this.tracks.get(this.tracks.laneTrack(seg.ref, 0)).length;
        const lanes = changing ? [seg.entryLane, seg.exitLane as number] : [seg.entryLane];
        for (const lane of lanes) {
          const target = changing && lane !== seg.entryLane;
          // The old lane only matters until the player has moved over.
          const hi = changing && !target ? LANE_SWITCH_END * edgeLength : seg.to + 0.5;
          // A car ahead in the new lane counts as if it were at least at the point where
          // the player moves over: the player drops back gently instead of cutting in.
          const switchAt = start + (LANE_SWITCH_START * edgeLength - seg.from) * scale;
          for (const e of this.occ[this.tracks.laneTrack(seg.ref, lane)] ?? []) {
            const u = this.entU[e]!;
            if (e === me || e === this.ghostId || u > hi) continue;
            const s = start + (u - seg.from) * scale;
            if (s > d) consider(target ? Math.max(s, switchAt) : s, this.entV[e]!);
          }
        }
      } else if (seg.kind === 'movement') {
        for (const e of this.occ[this.tracks.movementTrack(seg.ref)] ?? []) {
          if (e === me || e === this.ghostId) continue;
          const s = start + this.entU[e]!;
          if (s > d) consider(s, this.entV[e]!);
        }
      }
    }
    return { stopAt, leaderGap: gap, leaderSpeed };
  }

  // ---------------------------------------------------------------------------------
  // Pedestrians

  /**
   * May people step onto crossing c, needing it for `seconds`? Only if no car will
   * drive over it in that time: at a light, the street must stay red that long; no car
   * may be booked for (or about to ask for) a turn over it; and no car may be on the
   * zebra itself. In the final minutes the player's next turns are kept free too.
   */
  crossingClear(c: Crossing, seconds: number): boolean {
    const signal = this.signalAt.get(c.node);
    if (signal && signal.redTimeLeft(c.edge) < seconds) return false;
    // A light turning green early for the player: its red can't be counted on.
    if (signal && this.preempted.get(c.node) === signal.groupOf(c.edge)) return false;
    const movements = this.city.graph.movements;
    for (const m of c.movements) {
      if ((this.holders[m] ?? 0) > 0) return false;
      if ((this.eta[m] ?? Infinity) < PEDESTRIAN_GAP) return false;
      if (this.guarded.has(m)) return false;
      // Final minutes: nor may a car on the player's road ahead (an escort) be stopped
      // here, or the player would catch it up and be held behind it.
      if (this.urgent && this.onPlayersRoad(at(movements, m).fromEdge)) return false;
    }
    // The zebra lies just past the stop line, in the junction. Cars on their turns are
    // counted above (holders); this catches a nose past the line or a tail still in the
    // junction after a turn.
    const half = CAR_LENGTH / 2;
    const edges = this.city.graph.edges;
    for (let lane = 0; lane < at(edges, c.edge).lanes; lane++) {
      const track = this.tracks.laneTrack(c.edge, lane);
      const len = this.tracks.get(track).length;
      for (const e of this.occ[track] ?? []) {
        if (this.entU[e]! + half > len - 0.2) return false;
      }
    }
    for (let lane = 0; lane < at(edges, c.twin).lanes; lane++) {
      for (const e of this.occ[this.tracks.laneTrack(c.twin, lane)] ?? []) {
        if (this.entU[e]! - half < 0.3) return false;
      }
    }
    return true;
  }

  /** Are people on a zebra across a street of `group` at this light (waiting for its red)? */
  private peopleCrossingInto(signal: Signal, group: 0 | 1): boolean {
    const people = this.people;
    if (!people) return false;
    for (const c of people.network.crossings) {
      if (
        c.node === signal.plan.node &&
        signal.groupOf(c.edge) === group &&
        people.crossingBusy(c.id)
      )
        return true;
    }
    return false;
  }

  /** Is any lane of this edge part of the player's road ahead (final minutes)? */
  private onPlayersRoad(edge: number): boolean {
    const lanes = at(this.city.graph.edges, edge).lanes;
    for (let lane = 0; lane < lanes; lane++) {
      if (this.aheadTracks.has(this.tracks.laneTrack(edge, lane))) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------------
  // Intersections

  /**
   * May a car start turn `m` now? It needs: a green light (or a yellow it can't stop
   * for), no car on or booked for a crossing turn, no car with priority about to arrive
   * on a crossing or merging turn, and room on the road it turns into.
   */
  private canEnter(
    m: number,
    v: number,
    toEnd: number,
    isPlayer: boolean,
    priority: boolean,
  ): boolean {
    const movement = at(this.city.graph.movements, m);
    const signal = this.signalAt.get(movement.node);
    if (signal) {
      const color = signal.colorFor(movement.fromEdge);
      if (color === 'red') return false;
      if (color === 'yellow' && (v * v) / (2 * AI_COMFORT_DECEL) < toEnd - STOP_BACK) {
        return false;
      }
    }
    // People on a zebra this turn drives over: wait for them.
    if (this.people?.blocksMovement(m)) return false;
    const crosses = this.junctions.crosses[m] ?? [];
    const merges = this.junctions.merges[m] ?? [];
    if (!isPlayer && this.urgent) {
      // Final minutes: keep clear of the player's next turns and its road ahead.
      if (this.clashesWithClaim(m)) return false;
      if (
        !priority &&
        this.aheadTracks.has(this.tracks.laneTrack(movement.toEdge, movement.toLane))
      ) {
        return false;
      }
    }
    // Crossing or merging turns are used by one car at a time (followers on the same
    // turn may share it): the next car simply follows the first one out.
    for (const c of crosses) if ((this.holders[c] ?? 0) > 0) return false;
    for (const c of merges) if ((this.holders[c] ?? 0) > 0) return false;
    if (!priority) {
      const mine = this.junctions.priority[m] ?? 0;
      for (const c of crosses) {
        if (
          (this.junctions.priority[c] ?? 0) > mine &&
          (this.eta[c] ?? Infinity) < CROSS_GAP_TIME
        ) {
          return false;
        }
      }
      for (const c of merges) {
        if (
          (this.junctions.priority[c] ?? 0) > mine &&
          (this.eta[c] ?? Infinity) < MERGE_GAP_TIME
        ) {
          return false;
        }
      }
    }
    // Don't block the box: the lane after the turn must have room, or be moving.
    const exit = this.occ[this.tracks.laneTrack(movement.toEdge, movement.toLane)];
    const first = exit?.[0];
    if (first !== undefined && first !== this.playerId && first !== this.ghostId) {
      if (this.entU[first]! < EXIT_ROOM + CAR_LENGTH / 2 && this.entV[first]! < 1) return false;
    }
    return true;
  }

  /** No light at turn m's node, or it shows green for the turn's approach. */
  private lightIsGreen(m: number): boolean {
    const movement = at(this.city.graph.movements, m);
    const signal = this.signalAt.get(movement.node);
    return !signal || signal.colorFor(movement.fromEdge) === 'green';
  }

  /** Turn m crosses or merges into one of the player's claimed turns. */
  private clashesWithClaim(m: number): boolean {
    if (this.claimed.size === 0) return false;
    for (const c of this.junctions.crosses[m] ?? []) if (this.claimed.has(c)) return true;
    for (const c of this.junctions.merges[m] ?? []) if (this.claimed.has(c)) return true;
    return false;
  }

  private grant(car: AiCar): void {
    car.held = car.next;
    this.holders[car.next] = (this.holders[car.next] ?? 0) + 1;
    this.entGranted[car.id] = 1;
  }

  private release(m: number): void {
    if (m >= 0) this.holders[m] = Math.max(0, (this.holders[m] ?? 0) - 1);
  }

  // ---------------------------------------------------------------------------------
  // AI cars

  /** Takes the positions every car decides from this step (all cars move together). */
  private snapshot(player: PlayerInput): void {
    for (const t of this.occTouched) this.occ[t]!.length = 0;
    this.occTouched.length = 0;
    for (const m of this.etaTouched) this.eta[m] = Infinity;
    this.etaTouched.length = 0;

    const add = (track: number, id: number): void => {
      let list = this.occ[track];
      if (!list) {
        list = [];
        this.occ[track] = list;
      }
      if (list.length === 0) this.occTouched.push(track);
      list.push(id);
    };
    for (const car of this.cars) {
      if (!car.active) continue;
      this.entU[car.id] = car.u;
      this.entV[car.id] = car.v;
      this.entGranted[car.id] = car.held >= 0 ? 1 : 0;
      const t = this.tracks.get(car.track);
      if (t.kind === 'lane' && car.exitLane !== t.lane) {
        // Changing lanes: in the old lane first, both in the middle, then the new one.
        if (car.u < LANE_SWITCH_END * t.length) add(car.track, car.id);
        if (car.u > LANE_SWITCH_START * t.length) {
          add(this.tracks.laneTrack(t.edge, car.exitLane), car.id);
        }
      } else {
        add(car.track, car.id);
      }
      if (t.kind === 'lane' && car.next >= 0) this.noteApproach(car.next, t.length - car.u, car.v);
    }
    const p = this.playerOnTracks(player);
    if (p) {
      this.entU[this.playerId] = p.u;
      this.entV[this.playerId] = player.speed;
      const turn = this.playerTurns.find((t) => t.end > player.distance);
      this.entGranted[this.playerId] = turn && this.playerHeld.has(turn.movement) ? 1 : 0;
      for (const track of p.tracks) add(track, this.playerId);
      this.ghostOwnerU = -Infinity;
      if (p.ghost) {
        this.entU[this.ghostId] = p.ghost.u;
        this.entV[this.ghostId] = player.speed;
        this.entGranted[this.ghostId] = this.entGranted[this.playerId]!;
        this.ghostOwnerU = p.u;
        add(p.ghost.track, this.ghostId);
      }
      if (turn && turn.start > player.distance) {
        this.noteApproach(turn.movement, turn.start - player.distance, player.speed);
      }
    }
    const byPosition = (a: number, b: number): number => this.entU[a]! - this.entU[b]!;
    for (const t of this.occTouched) {
      const list = this.occ[t]!;
      if (list.length > 1) list.sort(byPosition);
    }
  }

  /** Records a car approaching turn m, if it's close and its light lets it go. */
  private noteApproach(m: number, toEnd: number, v: number): void {
    if (toEnd > APPROACH_RANGE) return;
    const movement = at(this.city.graph.movements, m);
    const signal = this.signalAt.get(movement.node);
    if (signal && signal.colorFor(movement.fromEdge) === 'red') return;
    const eta = toEnd / Math.max(v, 1);
    if (eta < (this.eta[m] ?? Infinity)) {
      if (this.eta[m] === Infinity) this.etaTouched.push(m);
      this.eta[m] = eta;
    }
  }

  private drive(car: AiCar, dt: number): void {
    const track = this.tracks.get(car.track);
    const onLane = track.kind === 'lane';
    const toEnd = track.length - car.u;

    // Final minutes: a car ahead of the player on its route drives at the limit and
    // turns off it if it can, so it never holds the player up.
    const escort = this.urgent && this.aheadTracks.has(car.track);
    if (escort && !car.escort && onLane && car.held < 0 && car.exitLane === track.lane) {
      this.chooseNext(car, true);
    }
    car.escort = escort;

    // Final minutes: a car booked to cross the player's path gives the booking back if
    // it can still stop comfortably, so it never ends up blocking the player.
    // Likewise when its light turns yellow: stop if it comfortably can, else go on.
    if (onLane && car.held >= 0 && (car.v * car.v) / (2 * AI_COMFORT_DECEL) < toEnd - STOP_BACK) {
      if ((this.urgent && this.clashesWithClaim(car.held)) || !this.lightIsGreen(car.held)) {
        this.release(car.held);
        car.held = -1;
      }
    }

    // Decide about the intersection ahead once it's about as far as IDM starts braking
    // for a stopped car. If the answer is "not yet", the stop line acts like one.
    const deciding = onLane && car.next >= 0 && car.held < 0 && toEnd <= this.aiDecision(car.v);
    if (deciding && this.firstInLine(car) && this.canEnter(car.next, car.v, toEnd, false, escort)) {
      this.grant(car);
    }

    // The car (or stop line) ahead.
    let gap = Infinity;
    let leaderSpeed = 0;
    const consider = (g: number, v: number): void => {
      if (g < gap) {
        gap = g;
        leaderSpeed = v;
      }
    };
    this.nearestAhead(car.track, car.u, car.id, 0, consider);
    if (onLane && car.exitLane !== track.lane) {
      const lane = this.tracks.laneTrack(track.edge, car.exitLane);
      this.nearestAhead(lane, car.u, car.id, 0, consider, LANE_SWITCH_START * track.length);
    }
    let cruiseAhead = Infinity;
    if (onLane) {
      if (car.next >= 0) {
        if (car.held < 0 && toEnd <= this.aiDecision(car.v)) {
          consider(toEnd - STOP_BACK + AI_MIN_GAP, 0);
        }
        const mt = this.tracks.movementTrack(car.next);
        this.nearestAhead(mt, -Infinity, car.id, toEnd, consider);
        this.nearestAhead(
          this.tracks.get(mt).nextLane,
          -Infinity,
          car.id,
          toEnd + this.tracks.get(mt).length,
          consider,
        );
        cruiseAhead = brakingCap(this.cruise(mt, car), toEnd, AI_COMFORT_DECEL);
      } else {
        consider(toEnd - STOP_BACK + AI_MIN_GAP, 0); // dead end: stop and be recycled
      }
    } else {
      this.nearestAhead(track.nextLane, -Infinity, car.id, toEnd, consider);
    }

    const v0 = escort ? this.maxSpeed(car.track) : this.cruise(car.track, car);
    let a = idmAccel(car.v, v0, gap, leaderSpeed, this.idm);
    // Ease off early for the turn ahead with comfortable braking.
    if (cruiseAhead < car.v)
      a = Math.min(a, Math.max(-AI_COMFORT_DECEL, (cruiseAhead - car.v) / dt));
    a = Math.min(AI_ACCEL, Math.max(-AI_MAX_DECEL, a));
    const v = Math.max(0, car.v + a * dt);
    let moved = ((car.v + v) / 2) * dt;
    // Never move into the car ahead, whatever the model says.
    if (gap !== Infinity) moved = Math.min(moved, Math.max(0, gap - 0.5));
    car.accel = (v - car.v) / dt;
    car.v = v;
    car.u += moved;
    car.still = v < 0.1 ? car.still + dt : 0;
    this.advanceTracks(car);
  }

  /** Moves a car onto the next track(s) once it runs off the end of the current one. */
  private advanceTracks(car: AiCar): void {
    for (;;) {
      const track = this.tracks.get(car.track);
      if (car.u < track.length) return;
      const over = car.u - track.length;
      if (track.kind === 'lane') {
        if (car.next < 0) {
          this.recycle(car);
          return;
        }
        if (car.held < 0) this.grant(car); // safety net; the stop line normally prevents this
        car.track = this.tracks.movementTrack(car.next);
        car.u = over;
      } else {
        this.release(car.held);
        car.held = -1;
        car.track = track.nextLane;
        car.u = over;
        car.exitLane = this.tracks.get(car.track).lane;
        this.chooseNext(car, false);
      }
    }
  }

  /** Every car ahead on this car's own lane(s) already has its turn booked. */
  private firstInLine(car: AiCar): boolean {
    const track = this.tracks.get(car.track);
    const lanes = [car.track];
    if (car.exitLane !== track.lane) lanes.push(this.tracks.laneTrack(track.edge, car.exitLane));
    for (const t of lanes) {
      for (const e of this.occ[t] ?? []) {
        if (e !== car.id && this.entU[e]! > car.u && !this.entGranted[e]) return false;
      }
    }
    return true;
  }

  /**
   * Reports the nearest entity on `track` ahead of position u (other than `self`),
   * with `offset` meters of road between the car and the start of that track.
   */
  private nearestAhead(
    track: number,
    u: number,
    self: number,
    offset: number,
    consider: (gap: number, v: number) => void,
    minU = -Infinity,
  ): void {
    for (const e of this.occ[track] ?? []) {
      if (e === self || this.entU[e]! <= u || this.entU[e]! < minU) continue;
      // Leave room for the player's lane change only if the player is ahead of this car.
      if (e === this.ghostId && this.ghostOwnerU < u) continue;
      const along = offset + this.entU[e]! - (u === -Infinity ? 0 : u);
      consider(along - CAR_LENGTH, this.entV[e]!);
      return;
    }
  }

  /** AI cars decide this far out: the gap at which IDM starts braking for a stopped car. */
  private aiDecision(v: number): number {
    return desiredGap(v, v, this.idm) + STOP_BACK + 5;
  }

  /** The speed a driver would like on a track. */
  private cruise(trackId: number, car: AiCar): number {
    const t = this.tracks.get(trackId);
    const cruise =
      t.kind === 'lane'
        ? (this.speeds.edgeCruise[t.edge] ?? 10)
        : (this.speeds.movementCruise[t.movement] ?? 5);
    return Math.min(cruise * car.speedShare, this.maxSpeed(trackId));
  }

  private maxSpeed(trackId: number): number {
    const t = this.tracks.get(trackId);
    return t.kind === 'lane'
      ? (this.speeds.edgeMax[t.edge] ?? 10)
      : (this.speeds.movementMax[t.movement] ?? 5);
  }

  /**
   * Picks the turn at the end of the car's lane: a weighted random choice among the
   * turns that start from its lane (so it never needs to change lanes), unless none do.
   * A car escorting the player prefers to leave the player's route.
   */
  private chooseNext(car: AiCar, escort: boolean): void {
    const track = this.tracks.get(car.track);
    const { movements, edges } = this.city.graph;
    let options = track.movements;
    if (options.length === 0) options = at(edges, track.edge).movements;
    if (options.length === 0) {
      car.next = -1;
      car.exitLane = track.lane;
      return;
    }
    const weights = options.map((mid) => {
      const m = at(movements, mid);
      let w = ROAD_TASTE[at(edges, m.toEdge).type];
      if (m.turn === 'straight') w *= STRAIGHT_TASTE;
      if (escort) {
        const leaves = !this.aheadTracks.has(this.tracks.laneTrack(m.toEdge, m.toLane));
        if (leaves) w *= m.turn === 'right' ? 60 : 20;
      }
      return w;
    });
    let roll = this.rng.float() * weights.reduce((x, y) => x + y, 0);
    let pick = options[options.length - 1] as number;
    for (let k = 0; k < options.length; k++) {
      roll -= weights[k] as number;
      if (roll < 0) {
        pick = options[k] as number;
        break;
      }
    }
    car.next = pick;
    car.exitLane = at(movements, pick).fromLane;
  }

  // ---------------------------------------------------------------------------------
  // The pool

  /** Recycles cars that are far away or stuck out of sight, and spawns new ones. */
  private manage(player: PlayerInput): void {
    if (this.cars.length === 0 || this.suspended) return;
    const { pos, heading } = player.route.sample(player.distance);
    for (const car of this.cars) {
      if (!car.active) continue;
      const p = this.tracks.approxPos(car.track, car.u);
      const d = distance(p, pos);
      const ahead = inView(p, pos, heading);
      const far = d > (ahead ? DESPAWN_AHEAD : DESPAWN);
      const stuck = car.still > STUCK_TIME && d > STUCK_MIN_DISTANCE && !ahead;
      if (far || stuck) this.recycle(car);
    }
    const initial = !this.filled;
    this.filled = true;
    let budget = initial ? this.cars.length : SPAWNS_PER_TICK;
    for (const car of this.cars) {
      if (budget <= 0) break;
      if (car.active) continue;
      if (this.spawn(car, pos, heading, initial)) budget--;
      else if (!initial) break; // no free spot found this time; try again next tick
    }
  }

  private spawn(car: AiCar, pos: Vec2, heading: number, initial: boolean): boolean {
    const total = this.spawnCumulative[this.spawnCumulative.length - 1] ?? 0;
    if (total <= 0) return false;
    for (let attempt = 0; attempt < SPAWN_TRIES; attempt++) {
      const track = at(
        this.spawnTracks,
        lowerBound(this.spawnCumulative, this.rng.float() * total),
      );
      const t = this.tracks.get(track);
      const u = this.rng.range(5, t.length - 30);
      const p = this.tracks.approxPos(track, u);
      const d = distance(p, pos);
      const min = initial ? INITIAL_MIN : inView(p, pos, heading) ? SPAWN_AHEAD_MIN : SPAWN_MIN;
      if (d < min || d > SPAWN_MAX) continue;
      if (this.urgent && this.aheadTracks.has(track)) continue;
      if (!this.laneFree(track, u)) continue;
      car.active = true;
      car.track = track;
      car.u = u;
      car.held = -1;
      car.still = 0;
      car.escort = false;
      car.speedShare = this.rng.range(this.config.speedShare[0], this.config.speedShare[1]);
      car.style = this.rng.float();
      car.exitLane = t.lane;
      this.chooseNext(car, false);
      car.v = this.cruise(track, car) * 0.8;
      car.accel = 0;
      car.prevTrack = track;
      car.prevU = u;
      car.prevExitLane = car.exitLane;
      return true;
    }
    return false;
  }

  /** No active car within SPAWN_CLEARANCE on this lane (or changing into it). */
  private laneFree(track: number, u: number): boolean {
    const t = this.tracks.get(track);
    for (const c of this.cars) {
      if (!c.active || Math.abs(c.u - u) >= SPAWN_CLEARANCE) continue;
      if (c.track === track) return false;
      const ct = this.tracks.get(c.track);
      if (ct.kind === 'lane' && ct.edge === t.edge) return false;
    }
    return true;
  }

  private recycle(car: AiCar): void {
    this.release(car.held);
    car.held = -1;
    car.active = false;
    car.v = 0;
  }
}

/** How far out a car decides about an intersection: braking distance plus a margin. */
function decisionDistance(v: number, brake: number): number {
  return (v * v) / (2 * brake) + DECISION_EXTRA;
}

const COS_VIEW = Math.cos(VIEW_HALF_ANGLE);

/** Is p within VIEW_HALF_ANGLE of the direction `heading` as seen from `eye`? */
function inView(p: Vec2, eye: Vec2, heading: number): boolean {
  const dx = p.x - eye.x;
  const dy = p.y - eye.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return true;
  return (dx * Math.cos(heading) + dy * Math.sin(heading)) / len > COS_VIEW;
}

/** Index of the first value ≥ x in a sorted array. */
function lowerBound(values: Float64Array, x: number): number {
  let lo = 0;
  let hi = values.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((values[mid] ?? 0) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function newCar(id: number): AiCar {
  return {
    id,
    active: false,
    track: 0,
    u: 0,
    v: 0,
    accel: 0,
    exitLane: 0,
    next: -1,
    held: -1,
    speedShare: 1,
    style: 0,
    still: 0,
    escort: false,
    prevTrack: 0,
    prevU: 0,
    prevExitLane: 0,
  };
}
