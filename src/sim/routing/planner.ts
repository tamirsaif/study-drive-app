import type { City } from '../city/generateCity';
import { occupiedSpots } from '../city/props';
import { at } from '../geometry';
import type { ParkingSpot } from '../roads/types';
import type { Rng } from '../rng';
import { aStar, pathTo, shortestTimesFrom, type EdgeFilter } from './pathfinding';
import { chooseNextMovement, filterFor, RecentStreets, type RoutePreference } from './randomWalk';
import {
  edgeSegment,
  movementSegment,
  PULL_LENGTH,
  PULL_SPEED,
  pullInSegment,
  pullOutSegment,
  Route,
} from './route';
import { speedsFor, type SpeedTable } from './speeds';

/** A final leg "fits" if its expected time is within this share of the target... */
const FIT_SHARE = 0.04;
/** ...or within this many seconds, whichever is larger. */
const FIT_SECONDS = 6;
/** Safety cap on detour steps while looking for a spot that fits. */
const MAX_DETOUR_STEPS = 500;
/** The view drive must fit in the spare time with this many seconds to spare. */
const VIEW_MARGIN = 40;
/** With less spare time than this (s), the view drive happens now or not at all. */
const VIEW_LAST_CHANCE = 420;

/**
 * Builds and changes the car's route: starting from a parked spot, wandering with
 * the weighted random walk, and committing to a final leg that ends in a parking spot.
 * It owns the Route; the Trip decides when to call it.
 */
export class RoutePlanner {
  readonly route = new Route();
  readonly speeds: SpeedTable;
  private readonly recent: RecentStreets;
  private readonly allowed: EdgeFilter;
  private readonly curbSpots: ParkingSpot[];

  private readonly city: City;
  private readonly preference: RoutePreference;
  private readonly rng: Rng;
  /**
   * A ready-made city's best view (see Scenery.viewDrive): a road the trip drives once,
   * if there is time. null once driven, or when the city has none.
   */
  private viewDrive: number | null;
  /** The view drive waits until this little spare time is left (s); picked per trip. */
  private viewAt: number | null = null;

  constructor(city: City, preference: RoutePreference, rng: Rng) {
    this.city = city;
    this.preference = preference;
    this.rng = rng;
    this.speeds = speedsFor(city);
    this.recent = new RecentStreets(city.graph.edges);
    this.allowed = filterFor(city, preference);
    this.viewDrive = city.scenery?.viewDrive ?? null;
    // Lots need proper driveway paths, so trips use curb spots, and only free ones:
    // spots with a parked car in them are never a start or a destination.
    const taken = occupiedSpots(city.props);
    this.curbSpots = city.parking.filter((s) => s.kind === 'curb' && !taken.has(s.id));
  }

  /** Picks a random curb spot to start from and pulls out of it. */
  startFromRandomSpot(): ParkingSpot {
    const spot = this.rng.pick(this.curbSpots);
    const edge = at(this.city.graph.edges, spot.edgeId);
    this.route.push(pullOutSegment(this.city, spot));
    this.pushEdge(spot.edgeId, spot.offset + PULL_LENGTH, edge.length, 0);
    return spot;
  }

  /** Adds one random-walk step: a turn at the end of the route plus the next road. */
  extendRandom(): void {
    const last = this.lastEdge();
    const mid = chooseNextMovement(
      this.city,
      last.ref,
      last.entryLane,
      this.recent,
      this.preference,
      this.rng,
    );
    this.followMovement(mid);
  }

  /**
   * Keeps extending until the route reaches `seconds` of cruise driving past `s`.
   * `spare` is how long the trip can still wander before it must head for a parking
   * spot (s); with enough of it, one extension is the drive to the city's best view.
   */
  extendAhead(s: number, seconds: number, spare = 0): void {
    while (this.route.nominalTimeBetween(s, this.route.length) < seconds) {
      const planned = this.route.nominalTimeBetween(s, this.route.length);
      if (!this.takeViewDrive(spare - planned)) this.extendRandom();
    }
  }

  /**
   * Routes to the city's view road by the quickest way, once per trip, at a moment
   * picked at random in the first half of the wandering. Skipped when it can't be
   * reached (avoiding highways) or wouldn't fit in the time left. Returns true if the
   * route was extended.
   */
  private takeViewDrive(spare: number): boolean {
    if (this.viewDrive === null) return false;
    this.viewAt ??= spare * this.rng.range(0.5, 0.95);
    if (spare > this.viewAt && spare > VIEW_LAST_CHANCE) return false;
    const target = this.viewDrive;
    this.viewDrive = null;
    const path = aStar(this.city.graph, this.speeds, this.lastEdge().ref, target, this.allowed);
    if (!path || path.movements.length === 0 || path.time + VIEW_MARGIN > spare) return false;
    for (const mid of path.movements) this.followMovement(mid);
    return true;
  }

  /**
   * Cuts the route back to the end of the first road that starts at least `distance`
   * past `s`, so the car can still drive smoothly onto whatever comes next.
   * Extends the route first if no such road exists yet. Returns false if the route
   * already ends in a parking spot and the car is too close to change it.
   */
  cutBackTo(s: number, distance: number): boolean {
    const segments = this.route.segments;
    for (let i = this.route.indexAt(s) + 1; i < segments.length; i++) {
      const seg = at(segments, i);
      if (seg.kind !== 'edge' || this.route.startOf(i) < s + distance) continue;
      // The road keeps its start and lane; its far end is reopened for a new turn.
      this.route.truncate(i + 1);
      const edge = at(this.city.graph.edges, seg.ref);
      this.route.replaceLast(
        edgeSegment(this.city, this.speeds, seg.ref, seg.from, edge.length, seg.entryLane, null),
      );
      return true;
    }
    if (this.route.last?.kind === 'pullIn') return false;
    this.extendRandom();
    return this.cutBackTo(s, distance);
  }

  /**
   * Ends the route in a parking spot about `budget` seconds of cruise driving past its
   * current end. All spots are priced with one Dijkstra search; if every spot is too
   * close, the route takes one more random-walk step (a short detour) and tries again.
   */
  planFinalLeg(budget: number, excludeSpot: number): ParkingSpot {
    let remaining = budget;
    for (let step = 0; ; step++) {
      const from = this.lastEdge().ref;
      const times = shortestTimesFrom(this.city.graph, this.speeds, from, this.allowed);
      let best: ParkingSpot | null = null;
      let bestGap = Infinity;
      for (const spot of this.curbSpots) {
        if (spot.id === excludeSpot) continue;
        const reach = times.time[spot.edgeId] ?? Infinity;
        if (reach === Infinity) continue;
        const t =
          reach +
          (spot.offset - PULL_LENGTH) / (this.speeds.edgeCruise[spot.edgeId] ?? 1) +
          PULL_LENGTH / PULL_SPEED;
        const gap = t - remaining;
        if (Math.abs(gap) < Math.abs(bestGap)) {
          best = spot;
          bestGap = gap;
        }
      }
      if (!best) throw new Error('No reachable parking spot');
      const fits = Math.abs(bestGap) <= Math.max(FIT_SECONDS, FIT_SHARE * remaining);
      // Too early for every spot: detour one more road. Otherwise take the best one.
      if (!fits && bestGap < 0 && step < MAX_DETOUR_STEPS) {
        const before = this.route.nominalTime;
        this.extendRandom();
        remaining -= this.route.nominalTime - before;
        continue;
      }
      for (const mid of pathTo(this.city.graph, times, best.edgeId)) this.followMovement(mid);
      this.finishAt(best);
      return best;
    }
  }

  private lastEdge() {
    const last = this.route.last;
    if (!last || last.kind !== 'edge' || last.exitLane !== null) {
      throw new Error('Route must end on an open road to extend it');
    }
    return last;
  }

  /** Closes the last road toward the movement's lane, then adds the turn and next road. */
  private followMovement(mid: number): void {
    const m = at(this.city.graph.movements, mid);
    const last = this.lastEdge();
    this.route.replaceLast(
      edgeSegment(this.city, this.speeds, last.ref, last.from, last.to, last.entryLane, m.fromLane),
    );
    this.route.push(movementSegment(this.city, this.speeds, mid));
    const next = at(this.city.graph.edges, m.toEdge);
    this.pushEdge(next.id, 0, next.length, m.toLane);
  }

  private pushEdge(edgeId: number, from: number, to: number, lane: number): void {
    this.route.push(edgeSegment(this.city, this.speeds, edgeId, from, to, lane, null));
    this.recent.visit(edgeId);
  }

  /** Shortens the last road to just before the spot and pulls in. */
  private finishAt(spot: ParkingSpot): void {
    const last = this.lastEdge();
    this.route.replaceLast(
      edgeSegment(
        this.city,
        this.speeds,
        last.ref,
        last.from,
        spot.offset - PULL_LENGTH,
        last.entryLane,
        0,
      ),
    );
    this.route.push(pullInSegment(this.city, spot));
  }
}
