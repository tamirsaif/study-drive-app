import * as THREE from 'three';
import {
  distance,
  offsetPolyline,
  pointAlong,
  polylineLength,
  type Polyline,
  type Vec2,
} from '../../sim/geometry';
import { toWorld } from '../coords';

/**
 * Collects simple coloured shapes (boxes, strips along a line, walls, flat polygons)
 * and turns them all into ONE mesh. However many bridges, railings and pillars the
 * scenery has, they cost a single draw call.
 *
 * Positions are given in map coordinates (x east, y north) plus a height; the builder
 * converts them to the 3D world.
 */

/** Height (m) at a distance (m) along a line. */
export type HeightAt = (d: number) => number;

export class SolidBuilder {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly color = new THREE.Color();

  /** A flat strip along `line`, between two sideways offsets (positive = right). */
  ribbon(
    line: Polyline,
    left: number,
    right: number,
    height: HeightAt | number,
    color: string,
  ): void {
    line = typeof height === 'number' ? line : densify(line);
    const a = offsetPolyline(line, left);
    const b = offsetPolyline(line, right);
    const along = distancesAlong(line);
    const h = heightFn(height);
    this.color.set(color);
    for (let i = 1; i < Math.min(a.length, b.length); i++) {
      const h0 = h(along[i - 1] ?? 0);
      const h1 = h(along[i] ?? 0);
      this.quad(
        toWorld(a[i - 1] as Vec2, h0),
        toWorld(b[i - 1] as Vec2, h0),
        toWorld(b[i] as Vec2, h1),
        toWorld(a[i] as Vec2, h1),
      );
    }
  }

  /** An upright strip along `line` (shifted sideways by `offset`), from bottom to top. */
  wall(
    line: Polyline,
    offset: number,
    bottom: HeightAt | number,
    top: HeightAt | number,
    color: string,
  ): void {
    line = typeof bottom === 'number' && typeof top === 'number' ? line : densify(line);
    const path = offsetPolyline(line, offset);
    const along = distancesAlong(line);
    const lo = heightFn(bottom);
    const hi = heightFn(top);
    this.color.set(color);
    for (let i = 1; i < path.length; i++) {
      const d0 = along[i - 1] ?? 0;
      const d1 = along[i] ?? 0;
      this.quad(
        toWorld(path[i - 1] as Vec2, lo(d0)),
        toWorld(path[i] as Vec2, lo(d1)),
        toWorld(path[i] as Vec2, hi(d1)),
        toWorld(path[i - 1] as Vec2, hi(d0)),
      );
    }
  }

  /**
   * A low wall with a top: two upright sides and a cap, `width` wide, centred `offset`
   * to the side of the line. Used for railings, kerbs and bridge barriers.
   */
  rail(
    line: Polyline,
    offset: number,
    width: number,
    bottom: HeightAt | number,
    top: HeightAt | number,
    color: string,
  ): void {
    this.wall(line, offset - width / 2, bottom, top, color);
    this.wall(line, offset + width / 2, bottom, top, color);
    this.ribbon(line, offset - width / 2, offset + width / 2, top, color);
  }

  /** A box: centre on the map, bottom and top heights, size across and along `heading`. */
  box(
    centre: Vec2,
    bottom: number,
    top: number,
    length: number,
    width: number,
    heading: number,
    color: string,
  ): void {
    const f = { x: Math.cos(heading) * (length / 2), y: Math.sin(heading) * (length / 2) };
    const s = { x: -Math.sin(heading) * (width / 2), y: Math.cos(heading) * (width / 2) };
    const corner = (i: number, j: number, h: number) =>
      toWorld({ x: centre.x + i * f.x + j * s.x, y: centre.y + i * f.y + j * s.y }, h);
    this.color.set(color);
    const ring: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (let k = 0; k < 4; k++) {
      const [i0, j0] = ring[k] as [number, number];
      const [i1, j1] = ring[(k + 1) % 4] as [number, number];
      this.quad(
        corner(i0, j0, bottom),
        corner(i1, j1, bottom),
        corner(i1, j1, top),
        corner(i0, j0, top),
      );
    }
    this.quad(corner(-1, -1, top), corner(1, -1, top), corner(1, 1, top), corner(-1, 1, top));
  }

  /** A straight bar between two points in the air (for cables and sloping struts). */
  beam(
    from: Vec2,
    fromHeight: number,
    to: Vec2,
    toHeight: number,
    thickness: number,
    color: string,
  ): void {
    const a = new THREE.Vector3(...toWorld(from, fromHeight));
    const b = new THREE.Vector3(...toWorld(to, toHeight));
    const dir = b.clone().sub(a).normalize();
    // Two directions at right angles to the bar, to give it thickness.
    const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize().multiplyScalar(thickness / 2);
    const up = new THREE.Vector3()
      .crossVectors(side, dir)
      .normalize()
      .multiplyScalar(thickness / 2);
    this.color.set(color);
    const p = (base: THREE.Vector3, i: number, j: number): [number, number, number] => [
      base.x + i * side.x + j * up.x,
      base.y + i * side.y + j * up.y,
      base.z + i * side.z + j * up.z,
    ];
    // A flat cross of two strips reads as a round cable from any side, for 4 triangles.
    this.quad(p(a, -1, 0), p(a, 1, 0), p(b, 1, 0), p(b, -1, 0));
    this.quad(p(a, 0, -1), p(a, 0, 1), p(b, 0, 1), p(b, 0, -1));
  }

  /** A flat polygon at one height. Works for shapes with notches (not only convex). */
  polygon(points: Polyline, height: number, color: string): void {
    const contour = points.map((p) => new THREE.Vector2(p.x, p.y));
    this.color.set(color);
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
      const a = points[i as number] as Vec2;
      const b = points[j as number] as Vec2;
      const c = points[k as number] as Vec2;
      this.triangle(toWorld(a, height), toWorld(b, height), toWorld(c, height));
    }
  }

  /**
   * A sloping strip between two lines with the same number of points. The colour fades
   * from `color` at the top to `bottomColor` (if given) at the bottom.
   */
  slope(
    top: Polyline,
    topHeight: number,
    bottom: Polyline,
    bottomHeight: number,
    color: string,
    bottomColor = color,
  ): void {
    const high = new THREE.Color(color);
    const low = new THREE.Color(bottomColor);
    for (let i = 1; i < Math.min(top.length, bottom.length); i++) {
      const a = toWorld(top[i - 1] as Vec2, topHeight);
      const b = toWorld(bottom[i - 1] as Vec2, bottomHeight);
      const c = toWorld(bottom[i] as Vec2, bottomHeight);
      const d = toWorld(top[i] as Vec2, topHeight);
      this.coloured([a, high], [b, low], [c, low]);
      this.coloured([a, high], [c, low], [d, high]);
    }
  }

  get isEmpty(): boolean {
    return this.positions.length === 0;
  }

  build(material: THREE.Material): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, material);
  }

  private quad(a: number[], b: number[], c: number[], d: number[]): void {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  /** A triangle with its own colour at each corner (blended across it). */
  private coloured(...corners: Array<[number[], THREE.Color]>): void {
    for (const [p, c] of corners) {
      this.positions.push(...p);
      this.colors.push(c.r, c.g, c.b);
    }
  }

  private triangle(a: number[], b: number[], c: number[]): void {
    this.positions.push(...a, ...b, ...c);
    for (let k = 0; k < 3; k++) this.colors.push(this.color.r, this.color.g, this.color.b);
  }
}

const heightFn = (h: HeightAt | number): HeightAt => (typeof h === 'number' ? () => h : h);

/**
 * The same line with a point every few meters. A height that changes along the line
 * (a bridge's arch) is only followed at the line's points, so long straight pieces
 * need more of them.
 */
export function densify(line: Polyline, step = 4): Polyline {
  const total = polylineLength(line);
  const pieces = Math.max(1, Math.ceil(total / step));
  const out: Polyline = [];
  for (let k = 0; k <= pieces; k++) out.push(pointAlong(line, (total * k) / pieces).pos);
  return out;
}

/** Distance from the start of a line to each of its points. */
function distancesAlong(line: Polyline): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) {
    out.push((out[i - 1] as number) + distance(line[i - 1] as Vec2, line[i] as Vec2));
  }
  return out;
}
