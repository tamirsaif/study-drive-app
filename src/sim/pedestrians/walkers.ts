import type { City } from '../city/generateCity';
import type { Park, ParkKind } from '../city/parkPaths';
import {
  angleDiff,
  at,
  distance,
  dot,
  fromHeading,
  headingOf,
  normalize,
  offsetPolyline,
  pointAlong,
  polylineLength,
  rightOf,
  slicePolyline,
  sub,
  type Vec2,
} from '../geometry';
import { CAR_PARK_TOP, LOT_TOP, SIDEWALK_HEIGHT, SIDEWALK_WIDTH } from '../roads/profiles';
import type { Rng } from '../rng';
import {
  ringPoint,
  sidesOf,
  sidewalksFor,
  type Crossing,
  type Side,
  type SidewalkNetwork,
} from './network';

/**
 * People walking round the city near the player.
 *
 * Each person strolls along a block's sidewalk (see network.ts). At a corner they turn
 * with the sidewalk; at a zebra crossing they sometimes cross. To cross they step up
 * to the curb, wait until it's safe, walk over, and carry on round the next block.
 *
 * "Safe" is decided by the traffic (the CrossingGate): at a traffic light the street
 * must have red for long enough to get across, and everywhere no car may be on the
 * zebra, booked to drive over it, or about to arrive. Once people are on a zebra, cars
 * wait for them (TrafficWorld checks `crossingBusy`), so nobody is ever driven into,
 * and since people only start when cars could stop gently, nobody brakes hard either.
 *
 * Parks and plazas have footpaths (city/parkPaths.ts). People passing a way in may turn
 * in, stroll the paths keeping right, stop now and then to look at the fountain, pond
 * or wheel, and leave by one of the ways out. Plazas round a fountain draw a crowd.
 *
 * Like the AI cars, people only exist within a few hundred meters of the player:
 * those left far behind are recycled and new ones appear out of sight.
 */

export interface CrossingGate {
  /** No car will drive over this crossing within the next `seconds`. */
  crossingClear(crossing: Crossing, seconds: number): boolean;
}

export type WalkerState = 'walk' | 'wait' | 'cross' | 'idle';

type LegKind =
  'side' | 'corner' | 'toCurb' | 'cross' | 'fromCurb' | 'back' | 'enter' | 'path' | 'exit' | 'none';

export interface Walker {
  readonly id: number;
  active: boolean;
  /** Random bits the renderer turns into a look: clothes, hair, build. */
  look: number;
  /** Body height as a share of an average adult (about 0.9–1.1). */
  size: number;
  /** This person's own walking speed (m/s). */
  pace: number;
  state: WalkerState;
  /** Pose now and one step ago, for smooth drawing between steps. */
  pos: Vec2;
  height: number;
  heading: number;
  /** Current speed (m/s) and total distance walked (m), for the legs' swing. */
  speed: number;
  walked: number;
  prevPos: Vec2;
  prevHeight: number;
  prevHeading: number;
  prevWalked: number;

  // Where on the sidewalk they are.
  ring: number;
  side: number;
  t: number;
  /** +1 walks anticlockwise round the block (street on the right), −1 clockwise. */
  dir: 1 | -1;
  /** Distance out from the buildings (m). */
  w: number;

  // The current leg: a short path to walk, and what happens at its end.
  leg: Vec2[];
  legLengths: number[];
  legLength: number;
  legD: number;
  legKind: LegKind;
  /** Side legs: t at the start and end, so t can be tracked while walking. */
  legT0: number;
  legT1: number;
  /** What a side leg ends at: a ring-crossing index, −1 a corner, −2 a pause, −3 a
   * way into a park. A path leg: 0 the next junction, −2 a pause, −4 a sharp turn. */
  event: number;
  /** The side leg ends a little before its crossing, and they'll cross there. */
  willCross: boolean;
  /** The crossing being used (toCurb, wait, cross, back), or −1. */
  crossing: number;
  /** Which end of it they started from. */
  fromEnd: 0 | 1;
  /** Sideways spot along the zebra (m), so people don't all stand in one place. */
  lane: number;
  /** The crossing they just used, so they don't turn straight round and use it again. */
  lastCrossing: number;
  /** Seconds left to stand (idle), or seconds waited so far (wait). */
  timer: number;

  // In a park (see city/parkPaths.ts).
  /** Index into network.parks, or −1 when on the sidewalk. */
  park: number;
  /** The path edge being walked (or just walked), and the node it leads to. */
  pathEdge: number;
  pathTo: number;
  /** How far right of the path's middle they walk (m): people keep right. */
  pathLane: number;
  /** The rest of a path edge, after a stop partway along it. */
  rest: Vec2[] | null;
  /** Seconds since entering the park, and how long they mean to stay. */
  parkTime: number;
  parkStay: number;
  /** The park just left, so nobody turns straight back into it. */
  lastPark: number;
  /** The way in (ring entrance index) a side leg ends at (event −3). */
  entrance: number;
}

/** How many people can exist at once, however busy the area. */
export const MAX_WALKERS = 160;
/** People exist within this distance of the player (m). */
export const WALK_RADIUS = 190;
const DESPAWN = WALK_RADIUS + 40;
/** New people appear at least this far away, or further where the player looks. */
const SPAWN_MIN = 70;
const SPAWN_AHEAD_MIN = WALK_RADIUS - 45;
const INITIAL_MIN = 10;
const VIEW_HALF_ANGLE = Math.PI / 3;
const MANAGE_INTERVAL = 1;
const SPAWNS_PER_TICK = 4;
const SPAWN_TRIES = 25;

/** Lanes on the sidewalk (distance from the buildings), clear of lamp posts and trees. */
const BUILDING_LANE: [number, number] = [0.45, 0.8];
const CURB_LANE: [number, number] = [1.55, 1.85];
/** Chance of crossing at each zebra you pass, and of stopping for a moment on a side. */
const CROSS_CHANCE = 0.45;
const PAUSE_CHANCE = 0.08;
/** People about to cross start bearing off toward the curb this far before the zebra (m). */
const APPROACH = 1.8;
const PAUSE_TIME: [number, number] = [4, 14];
/** Give up on a crossing without lights after waiting this long (s). */
const GIVE_UP_UNSIGNALLED = 40;
const GIVE_UP_SIGNALLED = 100;
/** Others may join a crossing for this long after the first person stepped out (s). */
const JOIN_WINDOW = 3;
/** After a crossing without lights empties, cars get this long before the next group (s). */
const COOLDOWN = 6;
/** People cross a little briskly. */
const CROSS_PACE = 1.08;
/** Spare time on top of the walk across when checking the light (s). */
const CROSS_MARGIN = 3;
const ACCEL = 1.4;
const BRAKE = 3;
/** Fastest turn (rad/s): a half turn takes about a second, like a person. */
const TURN_RATE = 3.2;
/** People look this far ahead along their path (m), so they start a turn early. */
const LOOK_AHEAD = 0.5;
/** Facing within the first angle of the way you're going you walk at full pace; past the
 * second you stop and turn first. So nobody walks sideways or backwards. */
const FACING_FULL = 0.25;
const FACING_STOP = 0.85;
/** Chance of turning in at each way into a park you pass. */
const ENTER_CHANCE: Record<ParkKind, number> = { park: 0.4, pond: 0.5, wheel: 0.6, plaza: 0.9 };
/** People per meter of footpath (before the time-of-day and weather factor). The open
 * plazas round a fountain draw the biggest crowds. */
const PATH_DENSITY: Record<ParkKind, number> = {
  park: 1 / 20,
  pond: 1 / 16,
  wheel: 1 / 11,
  plaza: 1 / 2,
};
/** Chance of stopping partway along a stretch of path, and for how long (s). */
const PATH_PAUSE: Record<ParkKind, number> = { park: 0.18, pond: 0.3, wheel: 0.35, plaza: 0.55 };
const PATH_PAUSE_TIME: [number, number] = [5, 22];
/** Walking line: this far right of the path's middle (m). Those who stop step to the edge. */
const PATH_LANE: [number, number] = [0.2, 0.55];
const STAND_IN = 0.3;
/** Paths join in a curve starting this far before the junction (m). */
const JUNCTION_CURVE = 2.5;
/** How long people stay in a park (s): between this and four times it, then they take
 * the next way out. People linger longest round a fountain. */
const STAY: Record<ParkKind, number> = { park: 60, pond: 80, wheel: 80, plaza: 150 };
/** Speed kept into a sharp turn between two legs (m/s). */
const PIVOT_SPEED = 0.35;
/** Walking behind someone closer than this (m), you slow to their pace. */
const FOLLOW_GAP = 1.3;

export class PedestrianWorld {
  readonly network: SidewalkNetwork;
  readonly walkers: Walker[] = [];
  /** How busy the streets are (1 = a normal day). */
  readonly density: number;
  time = 0;
  private readonly rng: Rng;
  private readonly sides: Array<[Side, Side, Side, Side]>;
  /** People on (or committed to) each crossing, and when it last filled and emptied. */
  private readonly onCrossing: Int32Array;
  private readonly busySince: Float64Array;
  private readonly clearedAt: Float64Array;
  private nextManage = 0;
  private filled = false;
  private suspended = false;
  /** Scratch list per ring, for walkers following each other. */
  private readonly byRing = new Map<number, Walker[]>();

  constructor(city: City, density: number, rng: Rng) {
    this.density = density;
    this.rng = rng;
    this.network = sidewalksFor(city);
    this.sides = this.network.rings.map((r) => sidesOf(r.lot));
    const n = this.network.crossings.length;
    this.onCrossing = new Int32Array(n);
    this.busySince = new Float64Array(n);
    this.clearedAt = new Float64Array(n).fill(-Infinity);
    for (let id = 0; id < MAX_WALKERS; id++) this.walkers.push(newWalker(id));
  }

  get activeCount(): number {
    let n = 0;
    for (const w of this.walkers) if (w.active) n++;
    return n;
  }

  /** True while someone is on (or stepping onto) a zebra that turn `m` drives over. */
  blocksMovement(m: number): boolean {
    for (const c of this.network.crossingsOfMovement[m] ?? []) {
      if ((this.onCrossing[c] ?? 0) > 0) return true;
    }
    return false;
  }

  crossingBusy(c: number): boolean {
    return (this.onCrossing[c] ?? 0) > 0;
  }

  /** During a long catch-up (hidden tab) nobody is simulated; they come back after. */
  setSuspended(suspended: boolean): void {
    if (suspended === this.suspended) return;
    this.suspended = suspended;
    if (suspended) {
      for (const w of this.walkers) if (w.active) this.recycle(w);
    } else {
      this.filled = false;
      this.nextManage = this.time;
    }
  }

  /** Start afresh round a new spot (the explorer jumping somewhere): everyone goes, and
   * the streets round the new spot fill straight away, as when the world starts. */
  refill(): void {
    for (const w of this.walkers) if (w.active) this.recycle(w);
    this.filled = false;
    this.nextManage = this.time;
  }

  step(dt: number, player: Vec2, heading: number, gate: CrossingGate): void {
    if (this.suspended || this.density <= 0) {
      this.time += dt;
      return;
    }
    if (this.time >= this.nextManage) {
      this.nextManage = this.time + MANAGE_INTERVAL;
      this.manage(player, heading);
    }
    this.groupByRing();
    for (const w of this.walkers) {
      w.prevPos = w.pos;
      w.prevHeight = w.height;
      w.prevHeading = w.heading;
      w.prevWalked = w.walked;
      if (w.active) this.move(w, dt, gate);
    }
    this.time += dt;
  }

  // ---------------------------------------------------------------------------------
  // Walking

  private move(w: Walker, dt: number, gate: CrossingGate): void {
    if (w.state === 'idle') {
      w.speed = 0;
      w.timer -= dt;
      if (w.park >= 0) w.parkTime += dt;
      this.turnToward(
        w,
        headingOf(w.park >= 0 ? this.towardFocus(w) : this.towardBuildings(w)),
        dt,
      );
      if (w.timer <= 0) {
        w.state = 'walk';
        if (w.park >= 0) this.resumePath(w);
        else this.planSide(w);
      }
      return;
    }
    if (w.state === 'wait') {
      w.speed = 0;
      w.timer += dt;
      const c = at(this.network.crossings, w.crossing);
      const into = w.fromEnd === 0 ? c.across : { x: -c.across.x, y: -c.across.y };
      this.turnToward(w, headingOf(into), dt);
      if (this.mayStart(c, gate)) {
        this.startCrossing(w, c);
      } else if (w.timer > (c.signal ? GIVE_UP_SIGNALLED : GIVE_UP_UNSIGNALLED)) {
        this.giveUp(w);
      }
      return;
    }

    // Turn toward the path just ahead, and only walk as fast as you're facing that way.
    const ahead = this.lookDirection(w);
    // No path left (a leg of zero length): don't move, just let it end.
    let facing = 0;
    if (ahead) {
      const target = headingOf(ahead);
      this.turnToward(w, target, dt);
      facing = smoothstep(FACING_STOP, FACING_FULL, Math.abs(angleDiff(w.heading, target)));
    }
    let wanted = (w.legKind === 'cross' ? w.pace * CROSS_PACE : w.pace) * facing;
    // Slow to a stop at the curb.
    if (w.legKind === 'toCurb')
      wanted = Math.min(wanted, Math.sqrt(2 * ACCEL * (w.legLength - w.legD)) + 0.1);
    if (w.legKind === 'side') wanted = Math.min(wanted, this.followSpeed(w));
    if (w.legKind === 'path') wanted = Math.min(wanted, this.pathFollowSpeed(w));
    if (w.park >= 0) w.parkTime += dt;
    // People pull up quicker than they set off, e.g. to turn a sharp corner.
    w.speed += Math.max(-BRAKE * dt, Math.min(ACCEL * dt, wanted - w.speed));
    w.legD += w.speed * dt;
    w.walked += w.speed * dt;
    for (let guard = 0; guard < 4 && w.legD >= w.legLength && w.active; guard++) {
      const over = w.legD - w.legLength;
      this.arrive(w);
      if (standing(w)) {
        w.legD = w.legLength;
        break;
      }
      w.legD = Math.min(over, w.legLength);
      // A sharp change of direction (onto or off a zebra by a corner): ease right
      // down and pivot rather than slide sideways.
      const next = this.legDirection(w);
      if (next && Math.abs(angleDiff(w.heading, headingOf(next))) > FACING_STOP) {
        w.legD = 0;
        w.speed = Math.min(w.speed, PIVOT_SPEED);
      }
    }
    this.place(w);
  }

  /** The end of a leg: decide what comes next. */
  private arrive(w: Walker): void {
    switch (w.legKind) {
      case 'side': {
        w.t = w.legT1;
        if (w.event === -2) {
          w.state = 'idle';
          w.timer = this.rng.range(PAUSE_TIME[0], PAUSE_TIME[1]);
          return;
        }
        if (w.event === -1) {
          this.turnCorner(w);
          return;
        }
        if (w.event === -3) {
          this.enterPark(w);
          return;
        }
        if (w.willCross) {
          const rc = at(at(this.network.rings, w.ring).crossings, w.event);
          this.goToCurb(w, rc.crossing, rc.end);
          return;
        }
        w.lastCrossing = -1;
        this.planSide(w);
        return;
      }
      case 'corner': {
        const s = this.sides[w.ring] as [Side, Side, Side, Side];
        if (w.dir > 0) {
          w.side = (w.side + 1) % 4;
          w.t = 0;
        } else {
          w.side = (w.side + 3) % 4;
          w.t = at(s, w.side).length;
        }
        this.planSide(w);
        return;
      }
      case 'toCurb':
        w.state = 'wait';
        w.timer = 0;
        w.speed = 0;
        return;
      case 'cross':
        this.finishCrossing(w);
        return;
      case 'fromCurb':
      case 'back':
        w.state = 'walk';
        this.planSide(w);
        return;
      case 'enter':
        this.atNode(w);
        return;
      case 'path':
        if (w.event === -4) {
          this.resumePath(w);
          return;
        }
        if (w.event === -2) {
          w.state = 'idle';
          w.speed = 0;
          w.timer = this.rng.range(PATH_PAUSE_TIME[0], PATH_PAUSE_TIME[1]);
          return;
        }
        this.atNode(w);
        return;
      case 'exit':
        w.park = -1;
        w.state = 'walk';
        this.planSide(w);
        return;
      default:
        this.planSide(w);
    }
  }

  /** Walk along the current side to the next crossing, the corner, or a pause. */
  private planSide(w: Walker): void {
    const ring = at(this.network.rings, w.ring);
    const side = at(at(this.sides, w.ring), w.side);
    let goal = w.dir > 0 ? side.length : 0;
    let event = -1;
    ring.crossings.forEach((rc, i) => {
      if (rc.side !== w.side) return;
      const ahead = (rc.t - w.t) * w.dir;
      if (ahead > 0.05 && ahead < (goal - w.t) * w.dir) {
        goal = rc.t;
        event = i;
      }
    });
    w.willCross = false;
    // A way into a park before that: maybe turn in.
    let entrance = -1;
    let entranceT = goal;
    ring.entrances.forEach((e, i) => {
      if (e.side !== w.side || e.park === w.lastPark) return;
      const ahead = (e.t - w.t) * w.dir;
      if (ahead > 0.3 && ahead < (entranceT - w.t) * w.dir) {
        entranceT = e.t;
        entrance = i;
      }
    });
    if (entrance >= 0) {
      const e = at(ring.entrances, entrance);
      if (this.rng.chance(ENTER_CHANCE[at(this.network.parks, e.park).kind])) {
        const room = Math.max(0, (entranceT - w.t) * w.dir);
        w.legKind = 'side';
        w.legT0 = w.t;
        w.legT1 = entranceT - w.dir * Math.min(APPROACH, room);
        w.event = -3;
        w.entrance = entrance;
        this.setLeg(w, [ringPoint(side, w.t, w.w), ringPoint(side, w.legT1, w.w)]);
        return;
      }
    }
    // Decide now whether to cross there, so people bear off toward the curb a
    // little before the zebra instead of turning sharply on the spot.
    if (event >= 0) {
      const rc = at(ring.crossings, event);
      if (rc.crossing !== w.lastCrossing && this.rng.chance(CROSS_CHANCE)) {
        w.willCross = true;
        const room = Math.max(0, (goal - w.t) * w.dir);
        goal -= w.dir * Math.min(APPROACH, room);
      }
    }
    const span = Math.abs(goal - w.t);
    if (!w.willCross && span > 16 && this.rng.chance(PAUSE_CHANCE)) {
      goal = w.t + (goal - w.t) * this.rng.range(0.3, 0.7);
      event = -2;
    }
    w.legKind = 'side';
    w.legT0 = w.t;
    w.legT1 = goal;
    w.event = event;
    this.setLeg(w, [ringPoint(side, w.t, w.w), ringPoint(side, goal, w.w)]);
  }

  /** A quarter circle round the block's corner onto the next side. */
  private turnCorner(w: Walker): void {
    const s = at(this.sides, w.ring);
    const from = at(s, w.side);
    const next = at(s, (w.side + (w.dir > 0 ? 1 : 3)) % 4);
    const corner = w.dir > 0 ? next.start : from.start;
    const a0 = headingOf(from.normal);
    const turn = angleDiff(a0, headingOf(next.normal));
    const points: Vec2[] = [];
    for (let i = 0; i <= 4; i++) {
      const a = a0 + (turn * i) / 4;
      points.push({ x: corner.x + Math.cos(a) * w.w, y: corner.y + Math.sin(a) * w.w });
    }
    w.legKind = 'corner';
    this.setLeg(w, points);
  }

  private goToCurb(w: Walker, crossing: number, end: 0 | 1): void {
    const c = at(this.network.crossings, crossing);
    w.crossing = crossing;
    w.fromEnd = end;
    // Step onto the near half of the zebra, ahead of you: never back the way you came.
    const side = at(at(this.sides, w.ring), w.side);
    const forward = (c.along.x * side.dir.x + c.along.y * side.dir.y) * w.dir;
    w.lane = (forward >= 0 ? 1 : -1) * this.rng.range(0.15, 1.1);
    w.legKind = 'toCurb';
    // Curve over to the curb: setting off along the sidewalk, arriving square to the
    // road. The bend's corner is the point on your walking line level with the curb spot.
    const curb = this.curbSpot(c, end, w.lane);
    const t = (curb.x - side.start.x) * side.dir.x + (curb.y - side.start.y) * side.dir.y;
    const bend = ringPoint(side, t, w.w);
    const ahead = ((bend.x - w.pos.x) * side.dir.x + (bend.y - w.pos.y) * side.dir.y) * w.dir;
    this.setLeg(w, ahead > 0.3 ? curve(w.pos, bend, curb) : [w.pos, curb]);
  }

  private curbSpot(c: Crossing, end: 0 | 1, lane: number): Vec2 {
    const curb = at(c.ends, end).curb;
    return { x: curb.x + c.along.x * lane, y: curb.y + c.along.y * lane };
  }

  /** May someone step onto crossing c now? */
  private mayStart(c: Crossing, gate: CrossingGate): boolean {
    const busy = (this.onCrossing[c.id] ?? 0) > 0;
    if (busy && this.time - (this.busySince[c.id] ?? 0) > JOIN_WINDOW) return false;
    if (!busy && !c.signal && this.time - (this.clearedAt[c.id] ?? -Infinity) < COOLDOWN) {
      return false;
    }
    const seconds = (2 * c.halfRoad + 1) / (0.95 * CROSS_PACE) + CROSS_MARGIN;
    return gate.crossingClear(c, seconds);
  }

  private startCrossing(w: Walker, c: Crossing): void {
    if ((this.onCrossing[c.id] ?? 0) === 0) this.busySince[c.id] = this.time;
    this.onCrossing[c.id] = (this.onCrossing[c.id] ?? 0) + 1;
    w.state = 'cross';
    w.legKind = 'cross';
    const other: 0 | 1 = w.fromEnd === 0 ? 1 : 0;
    this.setLeg(w, [this.curbSpot(c, w.fromEnd, w.lane), this.curbSpot(c, other, w.lane)]);
  }

  /** Off the road on the far side: let cars go, and step back onto the sidewalk. */
  private finishCrossing(w: Walker): void {
    const c = at(this.network.crossings, w.crossing);
    this.leaveCrossing(c.id);
    const end = at(c.ends, w.fromEnd === 0 ? 1 : 0);
    w.ring = end.ring;
    w.side = end.side;
    const side = at(at(this.sides, w.ring), w.side);
    const here = this.curbSpot(c, w.fromEnd === 0 ? 1 : 0, w.lane);
    w.t = clamp(
      (here.x - side.start.x) * side.dir.x + (here.y - side.start.y) * side.dir.y,
      0.3,
      side.length - 0.3,
    );
    // Carry on the way you were crossing, rather than doubling back round the corner.
    const across = w.fromEnd === 0 ? c.across : { x: -c.across.x, y: -c.across.y };
    this.chooseDirection(w, side.dir.x * across.x + side.dir.y * across.y);
    // Up onto the sidewalk and curve round the way you'll walk: the bend's corner is
    // where the line you crossed on meets your walking line.
    const bend = ringPoint(side, w.t, w.w);
    w.t = clamp(w.t + w.dir * 2, 0.3, side.length - 0.3);
    w.lastCrossing = c.id;
    w.crossing = -1;
    w.state = 'walk';
    w.legKind = 'fromCurb';
    this.setLeg(w, curve(here, bend, ringPoint(side, w.t, w.w)));
  }

  /** Waited too long: walk on along the sidewalk instead. */
  private giveUp(w: Walker): void {
    const ringCrossing = at(this.network.rings, w.ring).crossings.find(
      (rc) => rc.crossing === w.crossing,
    );
    const side = at(at(this.sides, w.ring), w.side);
    // Back onto the sidewalk on a slant, onward the way you were going.
    const t = ringCrossing ? ringCrossing.t : w.t;
    w.t = clamp(t + w.dir * 1.5, 0.3, side.length - 0.3);
    w.lastCrossing = w.crossing;
    w.crossing = -1;
    w.state = 'walk';
    w.legKind = 'back';
    this.setLeg(w, [w.pos, ringPoint(side, w.t, w.w)]);
  }

  private leaveCrossing(c: number): void {
    const n = Math.max(0, (this.onCrossing[c] ?? 0) - 1);
    this.onCrossing[c] = n;
    if (n === 0) this.clearedAt[c] = this.time;
  }

  /** Which way round the block to walk (the way `forward` points, if it clearly points
   * along the side), and the matching lane (keep right). */
  private chooseDirection(w: Walker, forward = 0): void {
    const coin = this.rng.chance(0.5);
    w.dir = Math.abs(forward) > 0.5 ? (forward > 0 ? 1 : -1) : coin ? 1 : -1;
    const lane = w.dir > 0 ? CURB_LANE : BUILDING_LANE;
    w.w = this.rng.range(lane[0], lane[1]);
  }

  /** Slow down behind someone walking the same way just ahead. */
  private followSpeed(w: Walker): number {
    let wanted = Infinity;
    for (const o of this.byRing.get(w.ring) ?? []) {
      if (o === w || o.side !== w.side || o.dir !== w.dir || Math.abs(o.w - w.w) > 0.5) continue;
      const ahead = (o.t - w.t) * w.dir;
      if (ahead > 0 && ahead < FOLLOW_GAP) wanted = Math.min(wanted, o.speed);
    }
    return wanted;
  }

  private groupByRing(): void {
    for (const list of this.byRing.values()) list.length = 0;
    for (const w of this.walkers) {
      if (!w.active || (w.legKind !== 'side' && w.legKind !== 'path')) continue;
      // Sidewalk walkers by ring; park walkers by park (negative keys).
      const key = w.legKind === 'path' ? -1 - w.park : w.ring;
      let list = this.byRing.get(key);
      if (!list) {
        list = [];
        this.byRing.set(key, list);
      }
      list.push(w);
    }
  }

  private setLeg(w: Walker, points: Vec2[]): void {
    w.leg = points;
    w.legLengths.length = 0;
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const d = distance(at(points, i - 1), at(points, i));
      w.legLengths.push(d);
      total += d;
    }
    w.legLength = total;
    w.legD = 0;
  }

  /** Puts the walker at legD along its leg, at the right height. */
  private place(w: Walker): void {
    w.pos = this.pointOnLeg(w, w.legD);
    if (w.legKind === 'side' && w.legLength > 1e-6) {
      w.t = w.legT0 + (w.legT1 - w.legT0) * Math.min(1, w.legD / w.legLength);
    }
    w.height = this.heightAt(w);
  }

  private heightAt(w: Walker): number {
    if (w.park >= 0) {
      // A park's paving is a touch higher than the sidewalk: ease up and down.
      const k = w.legLength > 1e-6 ? Math.min(1, w.legD / w.legLength) : 1;
      if (w.legKind === 'enter') return SIDEWALK_HEIGHT + (LOT_TOP - SIDEWALK_HEIGHT) * k;
      if (w.legKind === 'exit') return LOT_TOP + (SIDEWALK_HEIGHT - LOT_TOP) * k;
      return LOT_TOP;
    }
    if (
      w.legKind === 'cross' ||
      w.legKind === 'toCurb' ||
      w.legKind === 'fromCurb' ||
      w.legKind === 'back' ||
      w.state === 'wait'
    ) {
      const c = this.network.crossings[w.crossing >= 0 ? w.crossing : w.lastCrossing];
      if (c) {
        const s = Math.abs(
          (w.pos.x - c.center.x) * c.across.x + (w.pos.y - c.center.y) * c.across.y,
        );
        return SIDEWALK_HEIGHT * smoothstep(c.halfRoad - 0.1, c.halfRoad + 0.15, s);
      }
    }
    const ring = at(this.network.rings, w.ring);
    const dw = ring.driveway;
    if (dw && dw.side === w.side && w.legKind === 'side') {
      const inside = Math.min(w.t - dw.t0, dw.t1 - w.t);
      return CAR_PARK_TOP + (SIDEWALK_HEIGHT - CAR_PARK_TOP) * smoothstep(0.3, -0.3, inside);
    }
    return SIDEWALK_HEIGHT;
  }

  private legDirection(w: Walker): Vec2 | null {
    let d = w.legD;
    for (let i = 0; i < w.legLengths.length; i++) {
      const len = w.legLengths[i] ?? 0;
      if (d <= len || i === w.legLengths.length - 1) {
        const a = at(w.leg, i);
        const b = at(w.leg, i + 1);
        if (len < 1e-6) return null;
        return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
      }
      d -= len;
    }
    return null;
  }

  /** Where the path leads a little ahead of here (unit vector), or null if it's done. */
  private lookDirection(w: Walker): Vec2 | null {
    const d = Math.min(w.legD + LOOK_AHEAD, w.legLength);
    const p = this.pointOnLeg(w, d);
    const dx = p.x - w.pos.x;
    const dy = p.y - w.pos.y;
    const len = Math.hypot(dx, dy);
    if (len > 0.05) return { x: dx / len, y: dy / len };
    return w.legD < w.legLength ? this.legDirection(w) : null;
  }

  private pointOnLeg(w: Walker, legD: number): Vec2 {
    let d = legD;
    let i = 0;
    while (i < w.legLengths.length - 1 && d > (w.legLengths[i] ?? 0)) {
      d -= w.legLengths[i] ?? 0;
      i++;
    }
    const a = w.leg[i] ?? w.pos;
    const b = w.leg[i + 1] ?? a;
    const len = w.legLengths[i] ?? 0;
    const k = len > 1e-6 ? Math.min(1, d / len) : 1;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  }

  private towardBuildings(w: Walker): Vec2 {
    const n = at(at(this.sides, w.ring), w.side).normal;
    return { x: -n.x, y: -n.y };
  }

  private turnToward(w: Walker, target: number, dt: number): void {
    const diff = angleDiff(w.heading, target);
    const step = TURN_RATE * dt;
    w.heading += Math.max(-step, Math.min(step, diff));
  }

  // ---------------------------------------------------------------------------------
  // Parks

  /** From the sidewalk, curve in through the way into the park. */
  private enterPark(w: Walker): void {
    const e = at(at(this.network.rings, w.ring).entrances, w.entrance);
    const park = at(this.network.parks, e.park);
    const side = at(at(this.sides, w.ring), w.side);
    w.park = e.park;
    w.pathTo = e.node;
    w.pathEdge = -1;
    w.parkTime = 0;
    w.parkStay = this.rng.range(1, 4) * STAY[park.kind];
    w.rest = null;
    w.pathLane = this.rng.range(PATH_LANE[0], PATH_LANE[1]);
    w.legKind = 'enter';
    this.setLeg(w, curve(w.pos, ringPoint(side, e.t, w.w), at(park.nodes, e.node).pos));
  }

  /** At a junction or a way in: pick the next path, or leave. */
  private atNode(w: Walker): void {
    const park = at(this.network.parks, w.park);
    const node = at(park.nodes, w.pathTo);
    if (node.entrance && w.pathEdge >= 0 && w.parkTime > w.parkStay) {
      this.exitPark(w, park, w.pathTo);
      return;
    }
    // Onward, not back the way you came (unless it's a dead end).
    let options = node.edges.filter((e) => e !== w.pathEdge);
    if (options.length === 0) options = node.edges;
    const edge = options[Math.floor(this.rng.float() * options.length)];
    if (edge === undefined) {
      this.exitPark(w, park, w.pathTo);
      return;
    }
    this.walkEdge(w, park, edge, w.pathTo);
  }

  /** Walk one stretch of path from node `from`, keeping right; maybe stop partway. */
  private walkEdge(w: Walker, park: Park, edgeId: number, from: number): void {
    const edge = at(park.edges, edgeId);
    const forward = edge.a === from;
    const middle = forward ? edge.points : [...edge.points].reverse();
    const lane = offsetPolyline(middle, w.pathLane);
    const length = polylineLength(lane);
    const trim = Math.min(JUNCTION_CURVE, length / 3);
    // Coming from another path: a gentle curve round the junction. Turning back at a
    // dead end: aim a little further on, so the first step isn't sideways.
    const node = at(park.nodes, from).pos;
    const near = pointAlong(lane, trim).pos;
    const turn = dot(normalize(sub(node, w.pos)), normalize(sub(near, node)));
    const uTurn = edgeId === w.pathEdge;
    const sharp = !uTurn && w.pathEdge >= 0 && turn < -0.3;
    const s0 = Math.min(uTurn ? trim + 2 : trim, length);
    const s1 = Math.max(s0, length - trim);
    const start = pointAlong(lane, s0).pos;
    const head = w.pathEdge >= 0 && !uTurn && !sharp ? curve(w.pos, node, start) : [w.pos, start];
    w.pathEdge = edgeId;
    w.pathTo = forward ? edge.b : edge.a;
    w.legKind = 'path';
    w.rest = null;
    w.event = 0;
    if (sharp) {
      // A sharp fork: walk up to the junction, turn there, then set off (event −4).
      w.event = -4;
      w.rest = slicePolyline(lane, trim, s1);
      this.setLeg(w, [w.pos, node]);
      return;
    }
    if (s1 - s0 > 10 && this.rng.chance(PATH_PAUSE[park.kind])) {
      // Step to the edge a little further on, facing the fountain, pond or wheel.
      const stop = this.rng.range(s0 + 2, s1 - 5);
      const spot = this.standingSpot(w, park, lane, stop + 1.6);
      w.rest = slicePolyline(lane, stop + 3.2, s1);
      w.event = -2;
      this.setLeg(w, [...head, ...slicePolyline(lane, s0, stop).slice(1), spot]);
      return;
    }
    this.setLeg(w, [...head, ...slicePolyline(lane, s0, s1).slice(1)]);
  }

  /** Beside the walking line at distance s, at the path's edge on the side nearer the focus. */
  private standingSpot(w: Walker, park: Park, lane: Vec2[], s: number): Vec2 {
    const { pos, dir } = pointAlong(lane, s);
    const right = rightOf(dir);
    const toward = dot(right, sub(park.focus, pos)) >= 0 ? 1 : -1;
    const shift = toward * (park.width / 2 - STAND_IN) - w.pathLane;
    return { x: pos.x + right.x * shift, y: pos.y + right.y * shift };
  }

  /** After a stop: back onto the walking line and on to the next junction. */
  private resumePath(w: Walker): void {
    w.legKind = 'path';
    w.event = 0;
    this.setLeg(w, [w.pos, ...(w.rest ?? [])]);
    w.rest = null;
  }

  /** Out through a way in, onto the sidewalk, and off along it. */
  private exitPark(w: Walker, park: Park, nodeId: number): void {
    const node = at(park.nodes, nodeId);
    const e = node.entrance;
    const ringId = this.network.ringOfBlock[park.blockId];
    if (!e || ringId === undefined) return;
    const side = at(at(this.sides, ringId), e.side);
    w.ring = ringId;
    w.side = e.side;
    this.chooseDirection(w);
    const t = clamp(e.t + w.dir * 2.5, 0.3, side.length - 0.3);
    w.t = t;
    w.lastPark = w.park;
    w.legKind = 'exit';
    this.setLeg(w, [w.pos, ...curve(node.pos, ringPoint(side, e.t, w.w), ringPoint(side, t, w.w))]);
  }

  private towardFocus(w: Walker): Vec2 {
    const park = at(this.network.parks, w.park);
    const d = sub(park.focus, w.pos);
    const len = Math.hypot(d.x, d.y);
    return len > 0.5 ? { x: d.x / len, y: d.y / len } : fromHeading(w.heading);
  }

  /** On a path, slow behind someone walking the same way just ahead. */
  private pathFollowSpeed(w: Walker): number {
    let wanted = Infinity;
    const f = fromHeading(w.heading);
    for (const o of this.byRing.get(-1 - w.park) ?? []) {
      if (o === w || o.state !== 'walk') continue;
      const d = sub(o.pos, w.pos);
      const ahead = dot(d, f);
      const aside = Math.abs(d.x * f.y - d.y * f.x);
      if (ahead <= 0.2 || ahead > FOLLOW_GAP + 0.2 || aside > 0.5) continue;
      if (Math.cos(angleDiff(w.heading, o.heading)) < 0.5) continue;
      wanted = Math.min(wanted, o.speed);
    }
    return wanted;
  }

  // ---------------------------------------------------------------------------------
  // Spawning and recycling

  private manage(player: Vec2, heading: number): void {
    for (const w of this.walkers) {
      if (w.active && distance(w.pos, player) > DESPAWN) this.recycle(w);
    }
    // Rings near the player and how many people they'd hold.
    const near: number[] = [];
    const cumulative: number[] = [];
    let total = 0;
    let people = 0;
    this.network.rings.forEach((ring, i) => {
      const lot = ring.lot;
      const dx = Math.max(lot.minX - player.x, 0, player.x - lot.maxX);
      const dy = Math.max(lot.minY - player.y, 0, player.y - lot.maxY);
      if (Math.hypot(dx, dy) > WALK_RADIUS) return;
      const weight = ring.perimeter * ring.density;
      people += weight;
      total += weight;
      near.push(i);
      cumulative.push(total);
    });
    // Park paths near the player, as negative ids.
    this.network.parks.forEach((park, p) => {
      const lot = park.lot;
      const dx = Math.max(lot.minX - player.x, 0, player.x - lot.maxX);
      const dy = Math.max(lot.minY - player.y, 0, player.y - lot.maxY);
      if (Math.hypot(dx, dy) > WALK_RADIUS) return;
      const weight = park.length * PATH_DENSITY[park.kind];
      people += weight;
      total += weight;
      near.push(-1 - p);
      cumulative.push(total);
    });
    const target = Math.min(MAX_WALKERS, Math.round(people * this.density));
    const initial = !this.filled;
    this.filled = true;
    let active = this.activeCount;
    let budget = initial ? MAX_WALKERS : SPAWNS_PER_TICK;
    for (const w of this.walkers) {
      if (active >= target || budget <= 0 || total <= 0) break;
      if (w.active) continue;
      if (!this.spawn(w, near, cumulative, total, player, heading, initial)) break;
      active++;
      budget--;
    }
  }

  private spawn(
    w: Walker,
    near: number[],
    cumulative: number[],
    total: number,
    player: Vec2,
    heading: number,
    initial: boolean,
  ): boolean {
    for (let attempt = 0; attempt < SPAWN_TRIES; attempt++) {
      const pick = this.rng.float() * total;
      let k = 0;
      while (k < cumulative.length - 1 && (cumulative[k] ?? 0) < pick) k++;
      const ringId = at(near, k);
      if (ringId < 0) {
        if (this.spawnInPark(w, -1 - ringId, player, heading, initial)) return true;
        continue;
      }
      const sides = at(this.sides, ringId);
      const perimeter = sides[0].length * 2 + sides[1].length * 2;
      let along = this.rng.float() * perimeter;
      let side = 0;
      while (side < 3 && along > at(sides, side).length) {
        along -= at(sides, side).length;
        side++;
      }
      const len = at(sides, side).length;
      if (len < 2) continue;
      const t = clamp(along, 0.5, len - 0.5);
      const dir: 1 | -1 = this.rng.chance(0.5) ? 1 : -1;
      const lane = dir > 0 ? CURB_LANE : BUILDING_LANE;
      const wOut = this.rng.range(lane[0], lane[1]);
      const pos = ringPoint(at(sides, side), t, wOut);
      const d = distance(pos, player);
      const min = initial
        ? INITIAL_MIN
        : inView(pos, player, heading)
          ? SPAWN_AHEAD_MIN
          : SPAWN_MIN;
      if (d < min || d > WALK_RADIUS) continue;
      if (this.crowded(pos)) continue;
      this.wake(w, initial);
      w.ring = ringId;
      w.side = side;
      w.t = t;
      w.dir = dir;
      w.w = wOut;
      w.pos = pos;
      this.planSide(w);
      // A few people are already stood still: window shopping, waiting for a friend.
      if (this.rng.chance(0.12)) {
        w.state = 'idle';
        w.timer = this.rng.range(5, 30);
      }
      const facing = w.state === 'idle' ? this.towardBuildings(w) : this.legDirection(w);
      this.settle(w, facing);
      return true;
    }
    return false;
  }

  /** A new person: their look, build and pace, and a clean state. */
  private wake(w: Walker, initial: boolean): void {
    w.active = true;
    w.look = Math.floor(this.rng.float() * 4294967296) >>> 0;
    w.size = this.rng.range(0.92, 1.08);
    w.pace = this.rng.range(1.1, 1.55);
    w.speed = initial ? w.pace : 0;
    w.state = 'walk';
    w.crossing = -1;
    w.lastCrossing = -1;
    w.timer = 0;
    w.walked = this.rng.range(0, 10);
    w.park = -1;
    w.pathEdge = -1;
    w.rest = null;
    w.lastPark = -1;
    w.parkTime = 0;
  }

  /** Face the way given, and start drawing from here (no smoothing from elsewhere). */
  private settle(w: Walker, facing: Vec2 | null): void {
    w.heading = facing ? headingOf(facing) : 0;
    this.place(w);
    w.prevPos = w.pos;
    w.prevHeight = w.height;
    w.prevHeading = w.heading;
    w.prevWalked = w.walked;
  }

  /** Someone already in a park: strolling a path, or stood looking at the view. */
  private spawnInPark(
    w: Walker,
    p: number,
    player: Vec2,
    heading: number,
    initial: boolean,
  ): boolean {
    const park = at(this.network.parks, p);
    let pick = this.rng.float() * park.length;
    let edgeId = 0;
    while (edgeId < park.edges.length - 1 && pick > at(park.edges, edgeId).length) {
      pick -= at(park.edges, edgeId).length;
      edgeId++;
    }
    const edge = at(park.edges, edgeId);
    const forward = this.rng.chance(0.5);
    const laneOut = this.rng.range(PATH_LANE[0], PATH_LANE[1]);
    const lane = offsetPolyline(forward ? edge.points : [...edge.points].reverse(), laneOut);
    const length = polylineLength(lane);
    const end = Math.max(0, length - Math.min(JUNCTION_CURVE, length / 3));
    if (end < 1) return false;
    const s = this.rng.range(0.5, end);
    let pos = pointAlong(lane, s).pos;
    const d = distance(pos, player);
    const min = initial ? INITIAL_MIN : inView(pos, player, heading) ? SPAWN_AHEAD_MIN : SPAWN_MIN;
    if (d < min || d > WALK_RADIUS || this.crowded(pos)) return false;
    const ringId = this.network.ringOfBlock[park.blockId];
    if (ringId === undefined) return false;
    this.wake(w, initial);
    w.ring = ringId;
    w.park = p;
    w.pathEdge = edgeId;
    w.pathTo = forward ? edge.b : edge.a;
    w.pathLane = laneOut;
    w.parkStay = this.rng.range(1, 4) * STAY[park.kind];
    w.parkTime = this.rng.range(0, 0.6) * w.parkStay;
    w.legKind = 'path';
    w.event = 0;
    // Plenty are already stood still: watching the fountain, the ducks, the wheel.
    if (this.rng.chance(PATH_PAUSE[park.kind] * 0.8)) {
      pos = this.standingSpot(w, park, lane, s);
      w.pos = pos;
      w.rest = slicePolyline(lane, Math.min(end, s + 1.6), end);
      w.state = 'idle';
      w.speed = 0;
      w.timer = this.rng.range(PATH_PAUSE_TIME[0], PATH_PAUSE_TIME[1] * 1.5);
      this.setLeg(w, [pos, pos]);
      this.settle(w, this.towardFocus(w));
      return true;
    }
    w.pos = pos;
    this.setLeg(w, slicePolyline(lane, s, end));
    this.settle(w, this.legDirection(w));
    return true;
  }

  private crowded(p: Vec2): boolean {
    for (const o of this.walkers) if (o.active && distance(o.pos, p) < 1.5) return true;
    return false;
  }

  private recycle(w: Walker): void {
    if (w.crossing >= 0 && w.state === 'cross') {
      this.leaveCrossing(w.crossing);
    }
    w.active = false;
    w.crossing = -1;
    w.park = -1;
    w.speed = 0;
  }
}

function newWalker(id: number): Walker {
  const origin = { x: 0, y: 0 };
  return {
    id,
    active: false,
    look: 0,
    size: 1,
    pace: 1.3,
    state: 'walk',
    pos: origin,
    height: SIDEWALK_HEIGHT,
    heading: 0,
    speed: 0,
    walked: 0,
    prevPos: origin,
    prevHeight: SIDEWALK_HEIGHT,
    prevHeading: 0,
    prevWalked: 0,
    ring: 0,
    side: 0,
    t: 0,
    dir: 1,
    w: SIDEWALK_WIDTH / 2,
    leg: [origin, origin],
    legLengths: [0],
    legLength: 0,
    legD: 0,
    legKind: 'none',
    legT0: 0,
    legT1: 0,
    event: -1,
    willCross: false,
    crossing: -1,
    fromEnd: 0,
    lane: 0,
    lastCrossing: -1,
    timer: 0,
    park: -1,
    pathEdge: -1,
    pathTo: 0,
    pathLane: 0.4,
    rest: null,
    parkTime: 0,
    parkStay: 0,
    lastPark: -1,
    entrance: -1,
  };
}

/** Stood still: waiting at a curb or pausing. (A function, so TypeScript re-reads state.) */
function standing(w: Walker): boolean {
  return w.state === 'wait' || w.state === 'idle';
}

/** A smooth bend from a to b, leaving toward `corner` and arriving from it (a
 * quadratic Bézier curve, as a few short straight pieces). */
function curve(a: Vec2, corner: Vec2, b: Vec2): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i <= 6; i++) {
    const k = i / 6;
    const u = 1 - k;
    points.push({
      x: u * u * a.x + 2 * u * k * corner.x + k * k * b.x,
      y: u * u * a.y + 2 * u * k * corner.y + k * k * b.y,
    });
  }
  return points;
}

function inView(p: Vec2, from: Vec2, heading: number): boolean {
  const a = Math.atan2(p.y - from.y, p.x - from.x);
  return Math.abs(angleDiff(a, heading)) < VIEW_HALF_ANGLE;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
