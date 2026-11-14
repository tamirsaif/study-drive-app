/**
 * A tiny geometry builder (used by the asset script and the lab page): boxes and cylinders, grouped by
 * material name. Each material becomes one glTF "primitive", which is one draw call
 * per model once the model is instanced.
 *
 * Coordinates: y up, front +z, meters. UVs are in meters / 4, so a texture covers
 * 4 × 4 m (the lab's facade shader recomputes its own UVs anyway).
 */

export type V3 = [number, number, number];

export interface Part {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

const UV_SCALE = 1 / 4;

export class Shapes {
  readonly parts = new Map<string, Part>();

  private part(material: string): Part {
    let part = this.parts.get(material);
    if (!part) {
      part = { positions: [], normals: [], uvs: [], indices: [] };
      this.parts.set(material, part);
    }
    return part;
  }

  /** A flat four-sided face, corners in counter-clockwise order seen from outside. */
  quad(material: string, a: V3, b: V3, c: V3, d: V3, normal: V3): void {
    const part = this.part(material);
    const base = part.positions.length / 3;
    const corners = [a, b, c, d];
    // UVs: distance along the first edge and the last edge, in meters.
    const u = sub(b, a);
    const v = sub(d, a);
    const lu = Math.hypot(...u);
    const lv = Math.hypot(...v);
    const uvs: [number, number][] = [
      [0, 0],
      [lu, 0],
      [lu, lv],
      [0, lv],
    ];
    corners.forEach((p, i) => {
      part.positions.push(...p);
      part.normals.push(...normal);
      const uv = uvs[i] as [number, number];
      part.uvs.push(uv[0] * UV_SCALE, uv[1] * UV_SCALE);
    });
    part.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** An axis-aligned box from corner `min` to corner `max`. The bottom is left out. */
  box(material: string, min: V3, max: V3, bottom = false): void {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    this.quad(material, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
    this.quad(material, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]);
    this.quad(material, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]);
    this.quad(material, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
    this.quad(material, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]);
    if (bottom) {
      this.quad(material, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
    }
  }

  /** A box given by its centre and size, which is often easier to read. */
  block(material: string, center: V3, size: V3, bottom = false): void {
    const [cx, cy, cz] = center;
    const [sx, sy, sz] = size;
    this.box(
      material,
      [cx - sx / 2, cy - sy / 2, cz - sz / 2],
      [cx + sx / 2, cy + sy / 2, cz + sz / 2],
      bottom,
    );
  }

  /**
   * A cylinder with flat sides (low-poly) along an axis, from `start` for `length`
   * meters, with a cap on the far end.
   */
  cylinder(
    material: string,
    start: V3,
    radius: number,
    length: number,
    axis: 'x' | 'y' = 'y',
    sides = 8,
  ): void {
    const at = (angle: number, along: number): V3 => {
      const a = Math.cos(angle) * radius;
      const b = Math.sin(angle) * radius;
      return axis === 'y'
        ? [start[0] + a, start[1] + along, start[2] + b]
        : [start[0] + along, start[1] + a, start[2] + b];
    };
    const normal = (angle: number): V3 =>
      axis === 'y' ? [Math.cos(angle), 0, Math.sin(angle)] : [0, Math.cos(angle), Math.sin(angle)];
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const mid = (a0 + a1) / 2;
      // Wound so the face points outward for both axes.
      if (axis === 'y')
        this.quad(material, at(a1, 0), at(a0, 0), at(a0, length), at(a1, length), normal(mid));
      else this.quad(material, at(a0, 0), at(a1, 0), at(a1, length), at(a0, length), normal(mid));
    }
    // Cap: a fan of triangles, written as degenerate quads to keep one code path.
    const capNormal: V3 = axis === 'y' ? [0, 1, 0] : [1, 0, 0];
    const centre: V3 =
      axis === 'y'
        ? [start[0], start[1] + length, start[2]]
        : [start[0] + length, start[1], start[2]];
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      if (axis === 'y')
        this.quad(material, centre, at(a1, length), at(a0, length), centre, capNormal);
      else this.quad(material, centre, at(a0, length), at(a1, length), centre, capNormal);
    }
  }

  /** Total triangles, for the build log. */
  get triangles(): number {
    let total = 0;
    for (const part of this.parts.values()) total += part.indices.length / 3;
    return total;
  }
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
