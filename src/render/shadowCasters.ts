import * as THREE from 'three';

/**
 * Keeps the sun's shadow pass cheap in a big city.
 *
 * To draw shadows, the scene is drawn a second time from the sun's point of view,
 * but only a small area around the car (the "shadow area") ends up in the result.
 * Instanced meshes are all-or-nothing, though: if one building of a 1500-building
 * mesh is near the car, all 1500 are drawn again.
 *
 * So this takes over shadow casting for those meshes. The originals stop casting
 * shadows, and for each one there is a stand-in holding only the copies that can
 * reach the shadow area right now. The stand-ins live on their own layer, which only
 * the sun looks at: they cost nothing in the normal view. The list of nearby copies
 * is refreshed each time the car has moved a little.
 */

/** The layer only the sun's shadow camera sees. */
export const SHADOW_ONLY_LAYER = 1;
/** Refresh the stand-ins when the car has moved this far (m). */
const REFRESH_DISTANCE = 20;

/**
 * True if something at `point` with the given radius can cast a shadow into a square
 * shadow area of half-width `range` around `centre`, with sunlight coming from
 * `toSun`. What matters is the distance from the line of sunlight through the
 * centre, not the plain distance: at sunset a tower far away toward the sun still
 * shades the car.
 */
export function reachesShadowArea(
  point: THREE.Vector3,
  radius: number,
  centre: THREE.Vector3,
  toSun: THREE.Vector3,
  range: number,
): boolean {
  const dx = point.x - centre.x;
  const dy = point.y - centre.y;
  const dz = point.z - centre.z;
  const along = dx * toSun.x + dy * toSun.y + dz * toSun.z;
  const acrossSq = dx * dx + dy * dy + dz * dz - along * along;
  // The area is a square, so its corners are √2 times further out than its sides.
  const reach = range * Math.SQRT2 + radius;
  return acrossSq <= reach * reach;
}

interface Source {
  standIn: THREE.InstancedMesh;
  /** World matrix of every copy (16 numbers each), its centre and its radius. */
  matrices: Float32Array;
  centres: THREE.Vector3[];
  radii: number[];
}

export class ShadowCasters {
  readonly group = new THREE.Group();
  private readonly sources: Source[] = [];
  private readonly material = new THREE.MeshBasicMaterial();
  private readonly lastCentre = new THREE.Vector3(Infinity, 0, 0);
  private readonly lastSun = new THREE.Vector3();
  private readonly range: number;

  /**
   * @param roots every shadow-casting instanced mesh under these is taken over
   * @param range half-width of the sun's shadow area (m)
   */
  constructor(roots: THREE.Object3D[], range: number) {
    this.range = range;
    this.group.name = 'shadow-casters';
    const meshes: THREE.InstancedMesh[] = [];
    for (const root of roots) {
      root.updateWorldMatrix(true, true);
      root.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh && obj.castShadow) meshes.push(obj);
      });
    }
    // Meshes sharing a shape (the tree chunks, say) share one stand-in.
    const byShape = new Map<THREE.BufferGeometry, THREE.InstancedMesh[]>();
    for (const mesh of meshes) {
      byShape.set(mesh.geometry, [...(byShape.get(mesh.geometry) ?? []), mesh]);
      mesh.castShadow = false;
    }
    for (const [geometry, group] of byShape) this.sources.push(this.takeOver(geometry, group));
  }

  /**
   * Call every frame while the sun casts shadows.
   * @param centre middle of the shadow area (the car)
   * @param toSun unit vector from the ground toward the sun
   */
  update(centre: THREE.Vector3, toSun: THREE.Vector3): void {
    const moved = centre.distanceToSquared(this.lastCentre) > REFRESH_DISTANCE * REFRESH_DISTANCE;
    if (!moved && toSun.equals(this.lastSun)) return;
    this.lastCentre.copy(centre);
    this.lastSun.copy(toSun);
    // Reach a little further than needed, to cover the drive until the next refresh.
    const range = this.range + REFRESH_DISTANCE;
    for (const source of this.sources) {
      const out = source.standIn.instanceMatrix.array;
      let count = 0;
      source.centres.forEach((point, i) => {
        if (!reachesShadowArea(point, source.radii[i] as number, centre, toSun, range)) return;
        out.set(source.matrices.subarray(i * 16, i * 16 + 16), count * 16);
        count++;
      });
      source.standIn.count = count;
      source.standIn.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    // Shapes belong to the original meshes; only the stand-ins themselves are ours.
    for (const source of this.sources) source.standIn.dispose();
    this.material.dispose();
  }

  private takeOver(geometry: THREE.BufferGeometry, meshes: THREE.InstancedMesh[]): Source {
    const total = meshes.reduce((n, m) => n + m.count, 0);
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const sphere = geometry.boundingSphere as THREE.Sphere;
    const matrices = new Float32Array(total * 16);
    const centres: THREE.Vector3[] = [];
    const radii: number[] = [];
    const matrix = new THREE.Matrix4();
    let k = 0;
    for (const mesh of meshes) {
      for (let i = 0; i < mesh.count; i++, k++) {
        mesh.getMatrixAt(i, matrix);
        matrix.premultiply(mesh.matrixWorld);
        matrix.toArray(matrices, k * 16);
        centres.push(sphere.center.clone().applyMatrix4(matrix));
        radii.push(sphere.radius * matrix.getMaxScaleOnAxis());
      }
    }
    const standIn = new THREE.InstancedMesh(geometry, this.material, Math.max(1, total));
    standIn.count = 0;
    standIn.castShadow = true;
    standIn.layers.set(SHADOW_ONLY_LAYER);
    // The list already holds only what's needed; the mesh as a whole is never skipped.
    standIn.frustumCulled = false;
    standIn.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(standIn);
    return { standIn, matrices, centres, radii };
  }
}
