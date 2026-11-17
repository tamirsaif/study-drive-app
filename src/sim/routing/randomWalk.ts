import type { City } from '../city/generateCity';
import { at, pointAlong, type Rect, type Vec2 } from '../geometry';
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
  private counter = 0;
  private readonly edges: readonly RoadEdge[];

  constructor(edges: readonly RoadEdge[]) {
    this.edges = edges;
  }

  private street(edgeId: number): number {
    const twin = at(this.edges, edgeId).twin;
    return twin === null ? edgeId : Math.min(edgeId, twin);
  }

  visit(edgeId: number): void {
    this.lastUsed.set(this.street(edgeId), ++this.counter);
  }

  isRecent(edgeId: number): boolean {
    const used = this.lastUsed.get(this.street(edgeId));
    return used !== undefined && this.counter - used < RECENT_MEMORY;
  }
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
