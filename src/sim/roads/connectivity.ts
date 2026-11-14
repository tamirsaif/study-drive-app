import type { RoadGraph } from './types';

/**
 * True when every item can reach every other item by following `successors`.
 * Checked with one search forwards and one over the reversed links from item 0:
 * if both reach everything, every pair is connected through item 0.
 */
export function isStronglyConnected(
  count: number,
  successors: (item: number) => readonly number[],
): boolean {
  if (count === 0) return true;
  const reverse: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < count; i++) for (const j of successors(i)) reverse[j]?.push(i);
  return (
    reachableCount(count, successors) === count &&
    reachableCount(count, (i) => reverse[i] ?? []) === count
  );
}

function reachableCount(count: number, next: (item: number) => readonly number[]): number {
  const seen = new Uint8Array(count);
  const stack = [0];
  seen[0] = 1;
  let reached = 1;
  while (stack.length > 0) {
    const item = stack.pop() as number;
    for (const j of next(item)) {
      if (!seen[j]) {
        seen[j] = 1;
        reached++;
        stack.push(j);
      }
    }
  }
  return reached;
}

/**
 * Can the car get from every edge to every other edge using only allowed movements?
 * This is stricter than checking intersections: with U-turns banned, a car can be
 * trapped even when all intersections are linked by streets.
 */
export function roadGraphIsStronglyConnected(graph: RoadGraph): boolean {
  const next = graph.edges.map((edge) => [
    ...new Set(edge.movements.map((m) => graph.movements[m]?.toEdge ?? -1)),
  ]);
  return isStronglyConnected(graph.edges.length, (i) => next[i] ?? []);
}
