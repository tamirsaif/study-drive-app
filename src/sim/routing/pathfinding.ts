import { at, distance } from '../geometry';
import type { RoadEdge, RoadGraph } from '../roads/types';
import { movementTime, type SpeedTable } from './speeds';

/**
 * Shortest-time searches on the road graph. The "nodes" of the search are directed
 * edges and the links are allowed movements, so every route found obeys the turn
 * rules (no U-turns). Cost is expected driving time at cruise speed, so a longer
 * highway route can beat a shorter city one.
 *
 * Every search starts at the END of a start edge (where the car will be) and measures
 * time to the START of other edges.
 */

export type EdgeFilter = (edge: RoadEdge) => boolean;

export const allowAll: EdgeFilter = () => true;

export interface ShortestTimes {
  startEdge: number;
  /** Seconds to the start of each edge (Infinity if unreachable). */
  time: Float64Array;
  /** The movement used to enter each edge on its best path (-1 if none). */
  via: Int32Array;
  /** 1 if the best way into this edge is straight from the start edge. */
  direct: Uint8Array;
}

/** Dijkstra to every edge at once. Used to price every parking spot in one go. */
export function shortestTimesFrom(
  graph: RoadGraph,
  speeds: SpeedTable,
  startEdge: number,
  allowed: EdgeFilter = allowAll,
): ShortestTimes {
  return search(graph, speeds, startEdge, allowed, null);
}

/**
 * A* to a single target edge. The heuristic is straight-line distance at the fastest
 * speed limit in the city, which never overestimates, so the result is still the true
 * shortest time; it just explores fewer edges than Dijkstra.
 */
export function aStar(
  graph: RoadGraph,
  speeds: SpeedTable,
  startEdge: number,
  targetEdge: number,
  allowed: EdgeFilter = allowAll,
): { movements: number[]; time: number } | null {
  const result = search(graph, speeds, startEdge, allowed, targetEdge);
  const time = result.time[targetEdge] ?? Infinity;
  if (time === Infinity) return null;
  return { movements: pathTo(graph, result, targetEdge), time };
}

/** The movements from the start edge to `target`, read back from a search result. */
export function pathTo(graph: RoadGraph, result: ShortestTimes, target: number): number[] {
  const movements: number[] = [];
  let edge = target;
  for (let guard = 0; guard <= graph.edges.length; guard++) {
    const mid = result.via[edge] ?? -1;
    if (mid < 0) return [];
    movements.push(mid);
    if (result.direct[edge]) return movements.reverse();
    edge = at(graph.movements, mid).fromEdge;
  }
  throw new Error('pathTo: path did not lead back to the start');
}

export const edgeTime = (speeds: SpeedTable, e: RoadEdge): number =>
  e.length / (speeds.edgeCruise[e.id] ?? 1);

function search(
  graph: RoadGraph,
  speeds: SpeedTable,
  startEdge: number,
  allowed: EdgeFilter,
  target: number | null,
): ShortestTimes {
  const n = graph.edges.length;
  const time = new Float64Array(n).fill(Infinity);
  const via = new Int32Array(n).fill(-1);
  const direct = new Uint8Array(n);
  const done = new Uint8Array(n);
  const heap = new MinHeap();

  let guess: (id: number) => number = () => 0;
  if (target !== null) {
    let topSpeed = 0;
    for (const e of graph.edges) topSpeed = Math.max(topSpeed, e.speedLimit);
    const goal = edgeStart(graph, target);
    guess = (id) => distance(edgeStart(graph, id), goal) / topSpeed;
  }

  const relax = (fromCost: number, edge: RoadEdge, fromStart: boolean): void => {
    for (const mid of edge.movements) {
      const m = at(graph.movements, mid);
      const to = at(graph.edges, m.toEdge);
      if (!allowed(to)) continue;
      const cost = fromCost + movementTime(speeds, mid, m.length);
      if (cost < (time[to.id] as number)) {
        time[to.id] = cost;
        via[to.id] = mid;
        direct[to.id] = fromStart ? 1 : 0;
        heap.push(to.id, cost + guess(to.id));
      }
    }
  };

  relax(0, at(graph.edges, startEdge), true);
  while (heap.size > 0) {
    const id = heap.pop();
    if (done[id]) continue;
    done[id] = 1;
    if (id === target) break;
    const edge = at(graph.edges, id);
    relax((time[id] as number) + edgeTime(speeds, edge), edge, false);
  }
  return { startEdge, time, via, direct };
}

const edgeStart = (graph: RoadGraph, id: number) =>
  at(at(at(graph.edges, id).laneCenterlines, 0), 0);

/** A small binary min-heap of edge ids ordered by priority. */
class MinHeap {
  private readonly ids: number[] = [];
  private readonly keys: number[] = [];

  get size(): number {
    return this.ids.length;
  }

  push(id: number, key: number): void {
    let i = this.ids.length;
    this.ids.push(id);
    this.keys.push(key);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if ((this.keys[parent] as number) <= key) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): number {
    const top = this.ids[0] as number;
    const lastId = this.ids.pop() as number;
    const lastKey = this.keys.pop() as number;
    if (this.ids.length > 0) {
      this.ids[0] = lastId;
      this.keys[0] = lastKey;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let best = i;
        if (l < this.ids.length && (this.keys[l] as number) < (this.keys[best] as number)) best = l;
        if (r < this.ids.length && (this.keys[r] as number) < (this.keys[best] as number)) best = r;
        if (best === i) break;
        this.swap(i, best);
        i = best;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    [this.ids[a], this.ids[b]] = [this.ids[b] as number, this.ids[a] as number];
    [this.keys[a], this.keys[b]] = [this.keys[b] as number, this.keys[a] as number];
  }
}
