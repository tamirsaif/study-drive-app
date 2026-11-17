import * as THREE from 'three';

/**
 * Glues many small shapes (boxes, tubes, panels) into one mesh, each with its own
 * colour. A cabin built from sixty separate meshes would cost sixty draw calls; glued
 * together it costs one.
 */

export type V3 = [number, number, number];

export interface Placement {
  at?: V3;
  /** Rotation in radians, applied in x, y, z order. */
  rot?: V3;
  scale?: V3;
}

/** A fixed colour, or one chosen per triangle from its middle point and facing. */
export type Paint = string | ((middle: THREE.Vector3, normal: THREE.Vector3) => string);

export class Parts {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];

  /** Adds a shape (it is used up: don't reuse the geometry afterwards). */
  add(geometry: THREE.BufferGeometry, paint: Paint, place: Placement = {}): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(...(place.at ?? [0, 0, 0])),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...(place.rot ?? [0, 0, 0]))),
      new THREE.Vector3(...(place.scale ?? [1, 1, 1])),
    );
    g.applyMatrix4(matrix);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const fixed = typeof paint === 'string' ? new THREE.Color(paint) : null;
    const middle = new THREE.Vector3();
    const facing = new THREE.Vector3();
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i += 3) {
      if (typeof paint !== 'string') {
        middle.set(0, 0, 0);
        facing.set(0, 0, 0);
        for (let k = i; k < i + 3; k++) {
          middle.x += p.getX(k) / 3;
          middle.y += p.getY(k) / 3;
          middle.z += p.getZ(k) / 3;
          facing.x += n.getX(k);
          facing.y += n.getY(k);
          facing.z += n.getZ(k);
        }
        c.set(paint(middle, facing.normalize()));
      }
      const color = fixed ?? c;
      for (let k = i; k < i + 3; k++) {
        this.position.push(p.getX(k), p.getY(k), p.getZ(k));
        this.normal.push(n.getX(k), n.getY(k), n.getZ(k));
        this.color.push(color.r, color.g, color.b);
      }
    }
    geometry.dispose();
    if (g !== geometry) g.dispose();
    return this;
  }

  /**
   * @param shade optional brightness (0–1) by height: a cheap stand-in for the way
   *   light fades low down in a cabin.
   */
  build(shade?: (y: number) => number): THREE.BufferGeometry {
    if (shade) {
      for (let i = 0; i < this.color.length; i += 3) {
        const k = shade(this.position[i + 1] as number);
        this.color[i] = (this.color[i] as number) * k;
        this.color[i + 1] = (this.color[i + 1] as number) * k;
        this.color[i + 2] = (this.color[i + 2] as number) * k;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** A straight bar from a to b, `width` across and `height` tall (before it's tilted). */
export function beam(a: V3, b: V3, width: number, height: number): THREE.BufferGeometry {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const along = to.clone().sub(from);
  const g = new THREE.BoxGeometry(width, height, along.length());
  g.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), along.normalize()),
  );
  const mid = from.add(to).multiplyScalar(0.5);
  return g.translate(mid.x, mid.y, mid.z);
}

/**
 * A panel with a drawn side-outline, like a slice of bread cut to shape and then
 * stretched into a loaf.
 * - along 'x': the outline is (z, y) pairs, stretched from x0 to x1 (a dashboard).
 * - along 'z': the outline is (x, y) pairs, stretched from z0 to z1 (a door panel).
 */
export function prism(
  outline: Array<[number, number]>,
  from: number,
  to: number,
  along: 'x' | 'z',
): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([u, v]) => new THREE.Vector2(u, v)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: to - from, bevelEnabled: false });
  g.deleteAttribute('uv');
  // Extruding runs along +z. For 'x', turn the loaf so its length lies along x.
  if (along === 'z') return g.translate(0, 0, from);
  return g.rotateY(-Math.PI / 2).translate(to, 0, 0);
}
