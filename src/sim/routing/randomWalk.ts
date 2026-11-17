import type { City } from '../city/generateCity';
import { at, distance, dot, normalize, pointAlong, sub, type Rect, type Vec2 } from '../geometry';
import type { RoadEdge, RoadType } from '../roads/types';
import type { Rng } from '../rng';
import type { EdgeFilter } from './pathfinding';

export type RoutePreference = 'normal' | 'avoidHighways' | 'preferHighways';

export const ROUTE_PREFERENCES: readonly RoutePreference[] = [
  'normal',
  'avoidHighways',
  'preferHighways',
];

/** How strongly each road type is preferred, per route preference. */
const TYPE_WEIGHTS: Record<RoutePreference, Record<RoadType, number>> = {
  // Normal: an occasional highway stretch; exits are taken readily.
  normal: { local: 1, arterial: 1.4, highway: 1, ramp: 1.5 },
  avoidHighways: { local: 1, arterial: 1.4, highway: 0, ramp: 0 },
  // Prefer highways: seek out interchanges and rarely leave the highway.
  preferHighways: { local: 0.7, arterial: 1.5, highway: 3, ramp: 0.1 },
};
/** Extra weight for the short road out to a highway interchange. */
const TO_HIGHWAY_WEIGHTS: Record<RoutePreference, number> = {
  normal: 0.3,
  avoidHighways: 0,
  preferHighways: 15,
};
/** Going straight on is a bit more natural than turning at every corner. */
const STRAIGHT_BONUS = 1.5;
/** Roads along downtown blocks are more interesting to drive. */
const DOWNTOWN_BONUS = 1.6;
/** Roads driven recently are strongly avoided, so the trip doesn't circle one block. */
const RECENT_PENALTY = 0.03;
/** How many streets count as "recent". */
export const RECENT_MEMORY = 40;
/**
 * Every earlier drive along a street (beyond the recent ones) makes it this much less
 * likely again, so over a long trip the car keeps finding streets it hasn't seen.
 */
const REVISIT_PENALTY = 0.35;
/**
 * The walk drifts toward a far, little-visited part of the city (its "goal"), so it
 * crosses the map instead of circling one neighbourhood. A road heading straight for
 * the goal is e^2 ≈ 7 times likelier than one at right angles to it.
 */
const GOAL_PULL = 2;
/** A new goal is picked when the walk gets this close to the old one (m)... */
const GOAL_REACHED = 200;
/** ...or after this many roads, so an unreachable corner never traps it. */
const GOAL_STEPS = 45;
/** Candidate goals tried each time; the least-visited one wins. */
const GOAL_CANDIDATES = 8;
/** Streets within this distance of a candidate count toward how visited it is (m). */
const GOAL_AREA = 300;

/**
 * Which edges a route preference may use at all. Avoiding highways also rules out
 * the short roads to and from interchanges, since they only connect to the ramps.
 */
export function filterFor(city: City, preference: RoutePreference): EdgeFilter {
  if (preference !== 'avoidHighways') return () => true;
  return (e) =>
    e.type !== 'highway' &&
    e.type !== 'ramp' &&
    !leadsToHighway(city, e) &&
    at(city.graph.nodes, e.from).kind !== 'rampJunction';
}

const leadsToHighway = (city: City, e: RoadEdge): boolean =>
  at(city.graph.nodes, e.to).kind === 'rampJunction';

/**
 * Remembers recently driven streets. Both directions of a street count as the same
 * street, so turning around the block onto the way you came is avoided too.
 */
export class RecentStreets {
  private readonly lastUsed = new Map<number, number>();
  /** How many times each street has been driven this trip. */
  private readonly timesDriven = new Map<number, number>();
  private counter = 0;
  private readonly edges: readonly RoadEdge[];
  /** Where the walk is heading for now (see GOAL_PULL), and when it was picked. */
  goal: Vec2 | null = null;
  goalSince = 0;

  constructor(edges: readonly RoadEdge[]) {
    this.edges = edges;
  }

  private street(edgeId: number): number {
    const twin = at(this.edges, edgeId).twin;
    return twin === null ? edgeId : Math.min(edgeId, twin);
  }

  visit(edgeId: number): void {
    const street = this.street(edgeId);
    this.lastUsed.set(street, ++this.counter);
    this.timesDriven.set(street, (this.timesDriven.get(street) ?? 0) + 1);
  }

  isRecent(edgeId: number): boolean {
    const used = this.lastUsed.get(this.street(edgeId));
    return used !== undefined && this.counter - used < RECENT_MEMORY;
  }

  /** Times this street was driven before (both directions count). */
  visits(edgeId: number): number {
    return this.timesDriven.get(this.street(edgeId)) ?? 0;
  }

  /** Roads driven so far, for timing how long a goal has been chased. */
  get steps(): number {
    return this.counter;
  }

  /** How many drives along streets within GOAL_AREA of `pos` there were. */
  visitsNear(pos: Vec2): number {
    let n = 0;
    for (const [street, times] of this.timesDriven) {
      const e = at(this.edges, street);
      if (distance(midpoint(e), pos) < GOAL_AREA) n += times;
    }
    return n;
  }
}

const midpoints = new WeakMap<RoadEdge, Vec2>();
function midpoint(e: RoadEdge): Vec2 {
  let p = midpoints.get(e);
  if (!p) {
    p = pointAlong(e.centerline, e.length / 2).pos;
    midpoints.set(e, p);
  }
  return p;
}

/**
 * Keeps the walk's goal fresh: once it's reached (or chased too long), picks a new
 * one among a few random intersections, preferring the least-visited, farthest one.
 */
function updateGoal(city: City, here: Vec2, recent: RecentStreets, rng: Rng): Vec2 {
  const goal = recent.goal;
  if (goal && distance(goal, here) > GOAL_REACHED && recent.steps - recent.goalSince < GOAL_STEPS) {
    return goal;
  }
  const nodes = city.graph.nodes;
  let best: Vec2 | null = null;
  let bestScore = Infinity;
  for (let k = 0; k < GOAL_CANDIDATES; k++) {
    const node = rng.pick(nodes);
    // Fewer earlier drives nearby is better; among equals, farther away is better.
    const score = recent.visitsNear(node.pos) - distance(node.pos, here) / 1000;
    if (score < bestScore) {
      bestScore = score;
      best = node.pos;
    }
  }
  recent.goal = best ?? here;
  recent.goalSince = recent.steps;
  return recent.goal;
}

/** Per-edge "interest" multiplier, worked out once per city. */
const interestCache = new WeakMap<City, Float64Array>();

export function interestFor(city: City): Float64Array {
  let interest = interestCache.get(city);
  if (interest) return interest;
  const downtown = city.blocks.filter((b) => b.district === 'downtown').map((b) => b.bounds);
  interest = new Float64Array(city.graph.edges.length).fill(1);
  for (const e of city.graph.edges) {
    const mid = pointAlong(e.centerline, e.length / 2).pos;
    if (downtown.some((r) => near(r, mid, 12))) interest[e.id] = DOWNTOWN_BONUS;
  }
  // A ready-made city can mark roads worth driving for the view (bridge, seafront).
  for (const [id, pull] of city.scenery?.scenicEdges ?? []) {
    interest[id] = (interest[id] ?? 1) * pull;
  }
  interestCache.set(city, interest);
  return interest;
}

const near = (r: Rect, p: Vec2, margin: number): boolean =>
  p.x >= r.minX - margin &&
  p.x <= r.maxX + margin &&
  p.y >= r.minY - margin &&
  p.y <= r.maxY + margin;

/**
 * Picks the next movement at the end of `fromEdge` with a weighted random choice.
 * Each possible next road is weighted by road type (route preference), straight-on
 * bonus, downtown bonus and a big penalty if it was driven recently. Among the lanes
 * that lead there, it keeps the current lane if it can.
 */
export function chooseNextMovement(
  city: City,
  fromEdge: number,
  currentLane: number,
  recent: RecentStreets,
  preference: RoutePreference,
  rng: Rng,
): number {
  const { edges, movements } = city.graph;
  const interest = interestFor(city);
  const byTarget = new Map<number, number>();
  for (const mid of at(edges, fromEdge).movements) {
    const m = at(movements, mid);
    const existing = byTarget.get(m.toEdge);
    if (existing === undefined || m.fromLane === currentLane) byTarget.set(m.toEdge, mid);
  }

  const allowed = filterFor(city, preference);
  const here = at(edges, fromEdge).centerline;
  const end = at(here, here.length - 1);
  const goal = preference === 'preferHighways' ? end : updateGoal(city, end, recent, rng);
  const all = [...byTarget.values()];
  const usable = all.filter((mid) => allowed(at(edges, at(movements, mid).toEdge)));
  const options = usable.length > 0 ? usable : all;
  const weights = options.map((mid) => {
    const m = at(movements, mid);
    const to = at(edges, m.toEdge);
    let w = TYPE_WEIGHTS[preference][to.type] * (interest[to.id] ?? 1);
    if (leadsToHighway(city, to)) w *= TO_HIGHWAY_WEIGHTS[preference];
    if (m.turn === 'straight') w *= STRAIGHT_BONUS;
    if (recent.isRecent(to.id)) w *= RECENT_PENALTY;
    // Exploring the city: "prefer highways" skips it, since it would drag the car off
    // the ring. The goal only steers city streets; the highway reaches everywhere anyway.
    if (preference !== 'preferHighways') {
      if (!recent.isRecent(to.id)) w *= REVISIT_PENALTY ** recent.visits(to.id);
      if (to.type === 'local' || to.type === 'arterial') {
        w *= Math.exp(GOAL_PULL * towards(end, midpoint(to), goal));
      }
    }
    return w;
  });

  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return rng.pick(options);
  let roll = rng.float() * total;
  for (let k = 0; k < options.length; k++) {
    roll -= weights[k] as number;
    if (roll < 0) return options[k] as number;
  }
  return options[options.length - 1] as number;
}

/** From −1 (the road leads straight away from the goal) to 1 (straight toward it). */
function towards(from: Vec2, to: Vec2, goal: Vec2): number {
  if (distance(from, goal) < 1 || distance(from, to) < 1) return 0;
  return dot(normalize(sub(to, from)), normalize(sub(goal, from)));
}
