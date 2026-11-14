import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TrafficWorld } from '../sim/traffic/world';
import { toWorld, yawFromHeading } from './coords';

/**
 * Draws the AI cars. All of them share a few instanced meshes (body, cabin, tail
 * lights, headlights), so 120 cars cost four draw calls. Each frame only copies the
 * sim's poses into the instance matrices; nothing here decides how cars move.
 */

/** Same everyday colours as the parked cars, so traffic blends in. */
const CAR_COLORS = ['#b8c4d3', '#2f3a4a', '#9c2f2f', '#e6e1d6', '#3e6d8e', '#58614a', '#c78b3c'];
/** Braking harder than this (m/s²) lights the brake lights. */
const BRAKE_LIGHT_DECEL = 0.4;

const TAIL_DAY = new THREE.Color('#5a1414');
const TAIL_NIGHT = new THREE.Color('#b01c1c');
const TAIL_BRAKE = new THREE.Color('#ff3a2a');
const HEAD_DAY = new THREE.Color('#cfd3d6');
const HEAD_NIGHT = new THREE.Color('#fff4d6');

export class TrafficView {
  readonly group = new THREE.Group();
  private readonly world: TrafficWorld;
  private readonly bodies: THREE.InstancedMesh;
  private readonly cabins: THREE.InstancedMesh;
  private readonly tails: THREE.InstancedMesh;
  private readonly heads: THREE.InstancedMesh;
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly color = new THREE.Color();
  /** Lamp colours for the current time of day. */
  private readonly tailColor = TAIL_DAY.clone();
  private readonly headColor = HEAD_DAY.clone();

  constructor(world: TrafficWorld) {
    this.world = world;
    this.group.name = 'traffic';
    const n = Math.max(1, world.cars.length);
    // Shapes match the parked cars (cityProps.ts); models face −z.
    const body = new THREE.BoxGeometry(1.8, 0.75, 4.3).translate(0, 0.55, 0);
    const cabin = new THREE.BoxGeometry(1.6, 0.55, 2.2).translate(0, 1.2, 0.2);
    const tail = lampPair(2.16, 0.66);
    const head = lampPair(-2.16, 0.62);
    this.bodies = instanced(body, new THREE.MeshLambertMaterial({ flatShading: true }), n);
    this.cabins = instanced(cabin, new THREE.MeshLambertMaterial({ color: '#2b3440' }), n);
    // Unlit materials: the lamps' colour is their brightness, and bright ones bloom.
    this.tails = instanced(tail, new THREE.MeshBasicMaterial(), n);
    this.heads = instanced(head, new THREE.MeshBasicMaterial(), n);
    this.bodies.castShadow = true;
    this.bodies.receiveShadow = true;
    for (const mesh of [this.bodies, this.cabins, this.tails, this.heads]) {
      // Instances move every frame, so a precomputed bounding sphere would be wrong.
      mesh.frustumCulled = false;
      mesh.count = 0;
      // Give every instance a colour slot up front.
      for (let i = 0; i < n; i++) mesh.setColorAt(i, this.color.set('#ffffff'));
      this.group.add(mesh);
    }
  }

  setNight(night: number): void {
    this.tailColor.copy(TAIL_DAY).lerp(TAIL_NIGHT, night);
    this.headColor.copy(HEAD_DAY).lerp(HEAD_NIGHT, night);
  }

  /** Copies the sim's car poses in, `alpha` of the way from the last step to this one. */
  update(alpha: number): void {
    let k = 0;
    for (const car of this.world.cars) {
      if (!car.active) continue;
      const pose = this.world.carPose(car, alpha);
      this.position.set(...toWorld(pose.pos, pose.height));
      this.rotation.setFromAxisAngle(this.up, yawFromHeading(pose.heading));
      this.matrix.compose(this.position, this.rotation, this.scale);
      for (const mesh of [this.bodies, this.cabins, this.tails, this.heads]) {
        mesh.setMatrixAt(k, this.matrix);
      }
      this.bodies.setColorAt(k, this.color.set(CAR_COLORS[car.color] ?? '#888888'));
      this.tails.setColorAt(k, car.accel < -BRAKE_LIGHT_DECEL ? TAIL_BRAKE : this.tailColor);
      this.heads.setColorAt(k, this.headColor);
      k++;
    }
    for (const mesh of [this.bodies, this.cabins, this.tails, this.heads]) {
      mesh.count = k;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const mesh of [this.bodies, this.cabins, this.tails, this.heads]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }
}

/** Two small lamps across the car's front (z < 0) or back (z > 0). */
function lampPair(z: number, y: number): THREE.BufferGeometry {
  const lamp = (x: number) => new THREE.BoxGeometry(0.36, 0.16, 0.04).translate(x, y, z);
  const pair = mergeGeometries([lamp(-0.62), lamp(0.62)]);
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
