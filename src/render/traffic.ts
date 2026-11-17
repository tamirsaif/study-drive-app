import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TrafficWorld } from '../sim/traffic/world';
import { carStyleFromRoll } from '../sim/vehicles/catalog';
import type { LampPair } from './cars/carBody';
import { createCarMaterial } from './cars/carMaterial';
import { createCarBatch, fleetModels, paintColor, wantsFarShape } from './cars/fleet';
import { toWorld, yawFromHeading } from './coords';

/**
 * Draws the AI cars. Every car type shares one batch (see cars/fleet.ts), and the
 * glowing lamps are two instanced meshes, so all the traffic costs three draw calls
 * however many cars and types there are. Each frame only copies the sim's poses in;
 * nothing here decides how cars move.
 */

/** Braking harder than this (m/s²) lights the brake lights. */
const BRAKE_LIGHT_DECEL = 0.4;
/** The glowing lamps sit this far in front of the lamp shapes on the body (m). */
const LAMP_PROUD = 0.025;

const TAIL_DAY = new THREE.Color('#5a1414');
const TAIL_NIGHT = new THREE.Color('#b01c1c');
const TAIL_BRAKE = new THREE.Color('#ff3a2a');
const HEAD_DAY = new THREE.Color('#cfd3d6');
const HEAD_NIGHT = new THREE.Color('#fff4d6');

export class TrafficView {
  readonly group = new THREE.Group();
  private readonly world: TrafficWorld;
  private readonly bodies: THREE.BatchedMesh;
  private readonly nearIds: number[];
  private readonly farIds: number[];
  /** The batch's handle for each pooled car, and the look it was last given. */
  private readonly instanceIds: number[] = [];
  private readonly shownStyle: number[] = [];
  private readonly shownActive: boolean[] = [];
  private readonly shownFar: boolean[] = [];
  private readonly modelOf: number[] = [];
  private readonly tails: THREE.InstancedMesh;
  private readonly heads: THREE.InstancedMesh;
  private readonly material = createCarMaterial();
  private readonly matrix = new THREE.Matrix4();
  private readonly lampMatrix = new THREE.Matrix4();
  private readonly local = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly up = new THREE.Vector3(0, 1, 0);
  /** Lamp colours for the current time of day. */
  private readonly tailColor = TAIL_DAY.clone();
  private readonly headColor = HEAD_DAY.clone();

  constructor(world: TrafficWorld) {
    this.world = world;
    this.group.name = 'traffic';
    const n = Math.max(1, world.cars.length);
    const batch = createCarBatch(n, this.material);
    this.bodies = batch.mesh;
    this.nearIds = batch.nearIds;
    this.farIds = batch.farIds;
    this.bodies.castShadow = true;
    this.bodies.receiveShadow = true;
    // The batch skips cars out of view one by one; the whole mesh is never skipped.
    this.bodies.frustumCulled = false;
    for (let i = 0; i < world.cars.length; i++) {
      const id = this.bodies.addInstance(this.nearIds[0] as number);
      this.bodies.setVisibleAt(id, false);
      this.instanceIds.push(id);
      this.shownStyle.push(-1);
      this.shownActive.push(false);
      this.shownFar.push(false);
      this.modelOf.push(0);
    }
    this.group.add(this.bodies);

    // Unlit materials: the lamps' colour is their brightness, and bright ones bloom.
    this.tails = instanced(lampPair(), new THREE.MeshBasicMaterial(), n);
    this.heads = instanced(lampPair(), new THREE.MeshBasicMaterial(), n);
    const white = new THREE.Color('#ffffff');
    for (const mesh of [this.tails, this.heads]) {
      // Instances move every frame, so a precomputed bounding sphere would be wrong.
      mesh.frustumCulled = false;
      mesh.count = 0;
      // Give every instance a colour slot up front.
      for (let i = 0; i < n; i++) mesh.setColorAt(i, white);
      this.group.add(mesh);
    }
  }

  setNight(night: number): void {
    this.tailColor.copy(TAIL_DAY).lerp(TAIL_NIGHT, night);
    this.headColor.copy(HEAD_DAY).lerp(HEAD_NIGHT, night);
  }

  /**
   * Copies the sim's car poses in, `alpha` of the way from the last step to this one.
   * Cars far from `camera` switch to their simple shape.
   */
  update(alpha: number, camera: THREE.Vector3): void {
    const models = fleetModels();
    let k = 0;
    this.world.cars.forEach((car, i) => {
      const id = this.instanceIds[i] as number;
      if (car.active !== this.shownActive[i]) {
        this.shownActive[i] = car.active;
        this.bodies.setVisibleAt(id, car.active);
      }
      if (!car.active) return;
      const pose = this.world.carPose(car, alpha);
      this.position.set(...toWorld(pose.pos, pose.height));
      const far = wantsFarShape(this.position.distanceToSquared(camera), this.shownFar[i] === true);
      // A pooled car comes back as a different car: give it its new type and paint.
      const restyled = car.style !== this.shownStyle[i];
      if (restyled) {
        this.shownStyle[i] = car.style;
        const style = carStyleFromRoll(car.style);
        this.modelOf[i] = style.model;
        this.bodies.setColorAt(id, paintColor(style.paint));
      }
      if (restyled || far !== this.shownFar[i]) {
        this.shownFar[i] = far;
        const ids = far ? this.farIds : this.nearIds;
        this.bodies.setGeometryIdAt(id, ids[this.modelOf[i] as number] as number);
      }
      this.rotation.setFromAxisAngle(this.up, yawFromHeading(pose.heading));
      this.matrix.compose(this.position, this.rotation, this.scale);
      this.bodies.setMatrixAt(id, this.matrix);

      const model = models[this.modelOf[i] as number];
      if (!model) return;
      this.tails.setMatrixAt(k, this.lampAt(model.tail, LAMP_PROUD));
      this.heads.setMatrixAt(k, this.lampAt(model.head, -LAMP_PROUD));
      this.tails.setColorAt(k, car.accel < -BRAKE_LIGHT_DECEL ? TAIL_BRAKE : this.tailColor);
      this.heads.setColorAt(k, this.headColor);
      k++;
    });
    for (const mesh of [this.tails, this.heads]) {
      mesh.count = k;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.bodies.dispose();
    this.material.dispose();
    for (const mesh of [this.tails, this.heads]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }

  /** Stretches the unit lamp pair to this car type's lamps, on the current car. */
  private lampAt(lamps: LampPair, proud: number): THREE.Matrix4 {
    this.local.makeScale(lamps.x, lamps.height, 1);
    this.local.setPosition(0, lamps.y, lamps.z + proud);
    // Lamp width follows the spacing; every type's lamps are 0.58 of it wide.
    return this.lampMatrix.multiplyMatrices(this.matrix, this.local);
  }
}

/** Two flat lamps at x = ±1, each 0.58 wide and 1 tall, seen from front and back. */
function lampPair(): THREE.BufferGeometry {
  const lamp = (x: number) => new THREE.BoxGeometry(0.58, 1, 0.02).translate(x, 0, 0);
  const pair = mergeGeometries([lamp(-1), lamp(1)]);
  if (!pair) throw new Error('Could not build car lamps');
  return pair;
}

function instanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  count: number,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}
