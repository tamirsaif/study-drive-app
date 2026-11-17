import * as THREE from 'three';
import { CAR_MODELS, PAINT_NAMES, PAINTS } from '../../sim/vehicles/catalog';
import { buildCarBody, buildFarCar, buildWheel, type CarBuild } from './carBody';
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

/**
 * A car type's shapes: the full one (with wheels, for parked cars), the same without
 * wheels (moving cars draw theirs separately, spinning), a simple one for far away,
 * and the see-through parts of the near and far shapes (glass and the soft shadow).
 */
export interface FleetModel extends CarBuild {
  moving: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  farOverlay: THREE.BufferGeometry;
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
    const far = buildFarCar(options);
    return {
      ...buildCarBody(options),
      moving: buildCarBody({ ...options, wheels: false }).geometry,
      far: far.geometry,
      farOverlay: far.overlay,
    };
  });
  return models;
}

const paints = PAINT_NAMES.map((name) => new THREE.Color(PAINTS[name]));
const FALLBACK_PAINT = new THREE.Color('#888888');

/** The colour for a paint index from carStyleFromRoll. */
export function paintColor(index: number): THREE.Color {
  return paints[index] ?? FALLBACK_PAINT;
}

/** Which of a model's shapes a batch holds. */
export type BatchKind = 'parked' | 'moving' | 'overlay';

/**
 * An empty batch with room for `count` cars of any type. `nearIds[i]` and `farIds[i]`
 * are the batch's handles for the two shapes of CAR_MODELS[i].
 * - 'parked': whole cars, wheels included;
 * - 'moving': cars without wheels (drawn separately, see carWheels);
 * - 'overlay': only the see-through parts, for a transparent material.
 */
export function createCarBatch(
  count: number,
  material: THREE.Material,
  kind: BatchKind = 'parked',
): { mesh: THREE.BatchedMesh; nearIds: number[]; farIds: number[] } {
  const builds = fleetModels();
  const near = builds.map((b) =>
    kind === 'overlay' ? b.overlay : kind === 'moving' ? b.moving : b.geometry,
  );
  const far = builds.map((b) => (kind === 'overlay' ? b.farOverlay : b.far));
  const shapes = [...near, ...far];
  const vertices = shapes.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const indices = shapes.reduce((n, g) => n + (g.index?.count ?? 0), 0);
  const mesh = new THREE.BatchedMesh(Math.max(1, count), vertices, indices, material);
  // Solid cars don't need sorting; see-through parts are drawn back to front.
  mesh.sortObjects = kind === 'overlay';
  const nearIds = near.map((g) => mesh.addGeometry(g));
  const farIds = far.map((g) => mesh.addGeometry(g));
  return { mesh, nearIds, farIds };
}

let wheel: THREE.BufferGeometry | null = null;

/** One wheel of radius 1 m; scale it to each car's wheel radius (see buildWheel). */
export function unitWheel(): THREE.BufferGeometry {
  wheel ??= buildWheel(1, 12);
  return wheel;
}
