import * as THREE from 'three';

/**
 * Collects flat rectangles that show part of a shared picture (a "texture atlas"):
 * sign faces. All of them become one mesh, so hundreds of signs are one draw call.
 */

/** Part of the atlas: left, bottom, right, top, each 0–1. */
export type UvRect = [number, number, number, number];

export class FaceBuilder {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];
  private readonly phases: number[] = [];
  private readonly normals: number[] = [];
  private readonly indices: number[] = [];

  /**
   * A rectangle standing upright. `base` is the middle of its bottom edge, `normal` the
   * way it faces, and `offset` pushes it that many meters forward.
   */
  face(
    base: THREE.Vector3,
    normal: THREE.Vector3,
    width: number,
    height: number,
    offset: number,
    [u0, v0, u1, v1]: UvRect,
    color: THREE.Color = WHITE,
    phase = 0,
  ): void {
    // "Right" as seen by someone reading the sign (looking along −normal).
    const right = new THREE.Vector3(normal.z, 0, -normal.x);
    const o = base.clone().addScaledVector(normal, offset);
    const corner = (sx: number, sy: number) =>
      o
        .clone()
        .addScaledVector(right, sx * width * 0.5)
        .setY(o.y + sy * height);
    const first = this.positions.length / 3;
    const quad = [corner(-1, 0), corner(1, 0), corner(1, 1), corner(-1, 1)];
    const uv = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    quad.forEach((p, i) => {
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(normal.x, normal.y, normal.z);
      this.uvs.push(...(uv[i] as number[]));
      this.colors.push(color.r, color.g, color.b);
      this.phases.push(phase);
    });
    this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  /** A thin box (four upright sides) behind a face, to give a sign some thickness. */
  box(
    base: THREE.Vector3,
    normal: THREE.Vector3,
    width: number,
    height: number,
    depth: number,
  ): void {
    const none: UvRect = [0, 0, 0, 0];
    const right = new THREE.Vector3(normal.z, 0, -normal.x);
    const centre = base.clone().addScaledVector(normal, -depth / 2);
    this.face(centre, normal, width, height, depth / 2, none, BLACK);
    this.face(centre, normal.clone().negate(), width, height, depth / 2, none, BLACK);
    this.face(centre, right, depth, height, width / 2, none, BLACK);
    this.face(centre, right.clone().negate(), depth, height, width / 2, none, BLACK);
  }

  get isEmpty(): boolean {
    return this.indices.length === 0;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setAttribute('phase', new THREE.Float32BufferAttribute(this.phases, 1));
    g.setIndex(this.indices);
    g.computeBoundingSphere();
    return g;
  }
}

const WHITE = new THREE.Color(1, 1, 1);
const BLACK = new THREE.Color(0, 0, 0);

/** The direction a sim heading points, as a flat world vector. */
export function facingVector(heading: number): THREE.Vector3 {
  return new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
}
