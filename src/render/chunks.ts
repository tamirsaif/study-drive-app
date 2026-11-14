import type { Vec2 } from '../sim/geometry';

/**
 * Splits things into square chunks of the map. Each chunk becomes its own instanced
 * mesh with its own bounding sphere, so Three.js can skip whole chunks that are
 * behind the camera or outside the sun's shadow area ("chunk hiding"). One mesh for
 * the whole city would always be drawn in full.
 */
export const CHUNK_SIZE = 600;

export function chunked<T>(items: readonly T[], posOf: (item: T) => Vec2): T[][] {
  const cells = new Map<string, T[]>();
  for (const item of items) {
    const p = posOf(item);
    const key = `${Math.floor(p.x / CHUNK_SIZE)}:${Math.floor(p.y / CHUNK_SIZE)}`;
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(item);
  }
  // Sorted keys keep the build order stable from run to run.
  return [...cells.keys()].sort().map((k) => cells.get(k) as T[]);
}
