import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TrafficWorld } from '../sim/traffic/world';
import { carStyleFromRoll } from '../sim/vehicles/catalog';
import type { LampPair } from './cars/carBody';
import { createCarMaterial } from './cars/carMaterial';
import { createCarBatch, fleetModels, paintColor, unitWheel, wantsFarShape } from './cars/fleet';
import { toWorld, yawFromHeading } from './coords';

/**
 * Draws the AI cars. Every car type shares one batch (see cars/fleet.ts), their glass
 * and soft shadows share a second, see-through one, the wheels are one instanced mesh
 * and the glowing lamps two more, so all the traffic costs five draw calls however
 * many cars and types there are. Each frame only copies the sim's poses in; nothing
 * here decides how cars move. (The wheels' spin is just for show: it follows each
 * car's speed.)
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
  private readonly glass: THREE.BatchedMesh;
  private readonly glassIds: { near: number[]; far: number[] };
  private readonly glassInstance: number[] = [];
  private readonly wheels: THREE.InstancedMesh;
  /** Each pooled car's wheel rotation (radians). */
  private readonly spin: number[] = [];
  private readonly tails: THREE.InstancedMesh;
  private readonly heads: THREE.InstancedMesh;
  private readonly material = createCarMaterial();
  private readonly glassMaterial = createCarMaterial({ seeThrough: true, doubleSided: true });
  private readonly wheelMaterial = createCarMaterial();
  private readonly wheelMatrix = new THREE.Matrix4();
  private readonly wheelLocal = new THREE.Matrix4();
  private readonly turn = new THREE.Matrix4();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly matrix = new THREE.Matrix4();
  private readonly lampMatrix = new THREE.Matrix4();
  private readonly local = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  /** Lamp colours for the current time of day. */
  private readonly tailColor = TAIL_DAY.clone();
  private readonly headColor = HEAD_DAY.clone();

  constructor(world: TrafficWorld) {
    this.world = world;
    this.group.name = 'traffic';
    const n = Math.max(1, world.cars.length);
    const batch = createCarBatch(n, this.material, 'moving');
    const glass = createCarBatch(n, this.glassMaterial, 'overlay');
    this.glass = glass.mesh;
    this.glassIds = { near: glass.nearIds, far: glass.farIds };
    this.glass.frustumCulled = false;
    this.wheels = instanced(unitWheel(), this.wheelMaterial, n * 4);
    this.wheels.frustumCulled = false;
    this.wheels.castShadow = true;
    this.wheels.count = 0;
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
      const glassId = this.glass.addInstance(this.glassIds.near[0] as number);
      this.glass.setVisibleAt(glassId, false);
      this.glassInstance.push(glassId);
      this.spin.push(0);
      this.shownStyle.push(-1);
      this.shownActive.push(false);
      this.shownFar.push(false);
      this.modelOf.push(0);
    }
    this.group.add(this.bodies, this.glass, this.wheels);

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
   * Cars far from `camera` switch to their simple shape. `dt` (s) turns the wheels.
   */
  update(alpha: number, camera: THREE.Vector3, dt: number): void {
    const models = fleetModels();
    let k = 0;
    let w = 0;
    this.world.cars.forEach((car, i) => {
      const id = this.instanceIds[i] as number;
      const glassId = this.glassInstance[i] as number;
      if (car.active !== this.shownActive[i]) {
        this.shownActive[i] = car.active;
        this.bodies.setVisibleAt(id, car.active);
        this.glass.setVisibleAt(glassId, car.active);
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
      const modelIndex = this.modelOf[i] as number;
      if (restyled || far !== this.shownFar[i]) {
        this.shownFar[i] = far;
        const ids = far ? this.farIds : this.nearIds;
        this.bodies.setGeometryIdAt(id, ids[modelIndex] as number);
        const glassIds = far ? this.glassIds.far : this.glassIds.near;
        this.glass.setGeometryIdAt(glassId, glassIds[modelIndex] as number);
      }
      // Turned to its heading, and tilted nose-up or down on a ramp.
      this.euler.set(pose.pitch, yawFromHeading(pose.heading), 0);
      this.rotation.setFromEuler(this.euler);
      this.matrix.compose(this.position, this.rotation, this.scale);
      this.bodies.setMatrixAt(id, this.matrix);
      this.glass.setMatrixAt(glassId, this.matrix);

      const model = models[modelIndex];
      if (!model) return;
      const r = model.wheels.radius;
      this.spin[i] = ((this.spin[i] ?? 0) + (car.v * dt) / r) % (Math.PI * 2);
      // Far away the spin can't be seen, and the simple shape has wheels painted on.
      if (!far) {
        for (const [axle, z] of model.wheels.axles.entries()) {
          for (const side of [-1, 1]) {
            this.wheels.setMatrixAt(
              w++,
              this.wheelAt(
                model.wheels.x * side,
                r,
                z,
                side,
                axle === 0 ? pose.steer : 0,
                this.spin[i] ?? 0,
              ),
            );
          }
        }
      }
      this.tails.setMatrixAt(k, this.lampAt(model.tail, LAMP_PROUD));
      this.heads.setMatrixAt(k, this.lampAt(model.head, -LAMP_PROUD));
      this.tails.setColorAt(k, car.accel < -BRAKE_LIGHT_DECEL ? TAIL_BRAKE : this.tailColor);
      this.heads.setColorAt(k, this.headColor);
      k++;
    });
    this.wheels.count = w;
    this.wheels.instanceMatrix.needsUpdate = true;
    for (const mesh of [this.tails, this.heads]) {
      mesh.count = k;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.bodies.dispose();
    this.glass.dispose();
    this.wheels.dispose();
    this.material.dispose();
    this.glassMaterial.dispose();
    this.wheelMaterial.dispose();
    for (const mesh of [this.tails, this.heads]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }

  /**
   * One wheel on the current car: at (x, r, z) in car coordinates, steered, rolling
   * forward by `spin`. Left wheels are turned half round so their rims face out.
   */
  private wheelAt(
    x: number,
    r: number,
    z: number,
    side: number,
    steer: number,
    spin: number,
  ): THREE.Matrix4 {
    const local = this.wheelLocal.makeTranslation(x, r, z);
    local.multiply(this.turn.makeRotationY(steer + (side < 0 ? Math.PI : 0)));
    // Rolling forward (toward −z) turns the wheel backward about +x; the mirrored
    // left wheel's x points the other way.
    local.multiply(this.turn.makeRotationX(side < 0 ? spin : -spin));
    local.multiply(this.turn.makeScale(1, r, r));
    return this.wheelMatrix.multiplyMatrices(this.matrix, local);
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
