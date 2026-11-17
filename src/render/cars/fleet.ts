import * as THREE from 'three';
import { CAR_MODELS, PAINT_NAMES, PAINTS } from '../../sim/vehicles/catalog';
import { buildCarBody, buildFarCar, type CarBuild } from './carBody';
import { CAR_SHAPES } from './shapes';

/**
 * The shapes of every car type in the catalog, built once and shared by the moving
 * traffic and the parked cars.
 *
 * Both draw their cars through a THREE.BatchedMesh: unlike ordinary instancing (many
 * copies of *one* shape), a batch holds several different shapes and still draws
 * them all in a single draw call. That is what lets nine car types cost the same as
 * one.
 */

/** A car type's shapes: the full one, and a simple one for far away. */
export interface FleetModel extends CarBuild {
  far: THREE.BufferGeometry;
}

/** Cars further than this (m) are drawn with the simple shape. */
const FAR_DISTANCE = 130;
/** The switch back happens a little closer, so a car at the limit doesn't flicker. */
const NEAR_DISTANCE = 115;

/** Whether a car `distanceSq` (m²) away should use the simple shape, given what it uses now. */
export function wantsFarShape(distanceSq: number, farNow: boolean): boolean {
  const limit = farNow ? NEAR_DISTANCE : FAR_DISTANCE;
  return distanceSq > limit * limit;
}

let models: FleetModel[] | null = null;

/** One entry per CAR_MODELS entry, in the same order. */
export function fleetModels(): readonly FleetModel[] {
  models ??= CAR_MODELS.map((m) => {
    const options = { shape: CAR_SHAPES[m.kind], width: m.width };
    return { ...buildCarBody(options), far: buildFarCar(options) };
  });
  return models;
}

const paints = PAINT_NAMES.map((name) => new THREE.Color(PAINTS[name]));
const FALLBACK_PAINT = new THREE.Color('#888888');

/** The colour for a paint index from carStyleFromRoll. */
export function paintColor(index: number): THREE.Color {
  return paints[index] ?? FALLBACK_PAINT;
}

/**
 * An empty batch with room for `count` cars of any type. `nearIds[i]` and `farIds[i]`
 * are the batch's handles for the two shapes of CAR_MODELS[i].
 */
export function createCarBatch(
  count: number,
  material: THREE.Material,
): { mesh: THREE.BatchedMesh; nearIds: number[]; farIds: number[] } {
  const builds = fleetModels();
  const shapes = builds.flatMap((b) => [b.geometry, b.far]);
  const vertices = shapes.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const indices = shapes.reduce((n, g) => n + (g.index?.count ?? 0), 0);
  const mesh = new THREE.BatchedMesh(Math.max(1, count), vertices, indices, material);
  // Cars are solid, so drawing order doesn't matter: skip the per-frame sort.
  mesh.sortObjects = false;
  const nearIds = builds.map((b) => mesh.addGeometry(b.geometry));
  const farIds = builds.map((b) => mesh.addGeometry(b.far));
  return { mesh, nearIds, farIds };
}
