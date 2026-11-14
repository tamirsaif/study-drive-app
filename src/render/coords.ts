import type { Vec2 } from '../sim/geometry';

/**
 * The simulation works on a flat map: x east, y north. Three.js is 3D with y up and
 * the camera looking down −z by default. So map (x, y) becomes world (x, height, −y):
 * north on the map is "into the screen".
 */
export function toWorld(p: Vec2, height = 0): [number, number, number] {
  return [p.x, height, -p.y];
}

/**
 * Rotation about the world's up axis that makes an object's forward (−z) point along
 * a sim heading. Heading 0 (east) needs a quarter turn clockwise, hence − PI/2.
 */
export function yawFromHeading(heading: number): number {
  return heading - Math.PI / 2;
}
