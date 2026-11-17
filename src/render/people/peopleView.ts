import * as THREE from 'three';
import { MAX_WALKERS, type PedestrianWorld, type Walker } from '../../sim/pedestrians/walkers';
import { toWorld, yawFromHeading } from '../coords';
import { buildBodyShape } from './bodyShape';
import { lookFor, type Look } from './looks';
import { createPeopleMaterial, setPeopleNight } from './peopleMaterial';

/**
 * Draws the people on the sidewalks. Nothing here decides where they go: each frame
 * copies their poses from the simulation (blended between its last two steps, like
 * the cars) and hands them to the GPU.
 *
 * Three draw calls for everyone: the detailed shape for the few people near the
 * camera, the simple shape for the rest, and a soft shadow under each. People behind
 * the camera aren't sent at all.
 */

/** People closer than this to the camera get the detailed shape (m). */
const NEAR_DISTANCE = 26;
/** Further away than this a person is a few pixels tall: not drawn at all (m). */
const DRAW_DISTANCE = 140;
/** At most this many detailed people at once; the rest use the simple shape. */
const MAX_NEAR = 18;
/** Distance walked per full walk cycle (two steps) for an average adult (m). */
const STRIDE = 1.45;
/** Radius of a sphere round a person (with an umbrella), for skipping unseen ones. */
const BOUNDS = 1.3;
const SHADOW_DAY = 0.42;
const SHADOW_NIGHT = 0.22;

interface Batch {
  mesh: THREE.InstancedMesh;
  attributes: Record<AttributeName, THREE.InstancedBufferAttribute>;
}

const ATTRIBUTES = {
  aSkin: 3,
  aHair: 3,
  aTop: 3,
  aBottom: 3,
  aAccent: 3,
  aStyle: 4,
  aBody: 4,
  aWalk: 4,
} as const;
type AttributeName = keyof typeof ATTRIBUTES;

export class PeopleView {
  readonly group = new THREE.Group();
  private readonly world: PedestrianWorld;
  private readonly material = createPeopleMaterial();
  private readonly near: Batch;
  private readonly far: Batch;
  private readonly shadows: THREE.InstancedMesh;
  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  /** Each person's look, worked out once per person (recomputed when they're reused). */
  private readonly looks: Array<Look | null> = [];
  private readonly lookBits: number[] = [];
  private raining = false;
  private readonly frustum = new THREE.Frustum();
  private readonly viewProjection = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly color = new THREE.Color();
  private readonly order: Array<{ walker: Walker; distance: number }> = [];

  constructor(world: PedestrianWorld) {
    this.world = world;
    this.group.name = 'people';
    this.near = this.batch(buildBodyShape('near'), MAX_NEAR);
    this.far = this.batch(buildBodyShape('far'), MAX_WALKERS);
    this.near.mesh.name = 'people-near';
    this.far.mesh.name = 'people-far';

    // Soft round shadows: a flat square whose alpha fades from the middle out.
    this.shadowMaterial = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      depthWrite: false,
      alphaMap: shadowTexture(),
      opacity: SHADOW_DAY,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.shadows = new THREE.InstancedMesh(plane, this.shadowMaterial, MAX_WALKERS);
    this.shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shadows.frustumCulled = false;
    this.shadows.count = 0;
    this.shadows.name = 'people-shadows';
    this.group.add(this.shadows, this.far.mesh, this.near.mesh);
    for (let i = 0; i < world.walkers.length; i++) {
      this.looks.push(null);
      this.lookBits.push(-1);
    }
  }

  setNight(night: number): void {
    setPeopleNight(night);
    this.shadowMaterial.opacity = SHADOW_DAY + (SHADOW_NIGHT - SHADOW_DAY) * night;
  }

  /** Rain brings out umbrellas (only for people who appear or are restyled after). */
  setRain(raining: boolean): void {
    if (raining === this.raining) return;
    this.raining = raining;
    this.lookBits.fill(-1);
  }

  /**
   * Copies the people in, `alpha` of the way from the last sim step to this one.
   * `time` (s) drives breathing and glances while people stand.
   */
  update(alpha: number, camera: THREE.Camera, time: number): void {
    camera.updateMatrixWorld();
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection);
    const eye = camera.getWorldPosition(this.position.clone());

    // Who can be seen, nearest first (the nearest get the detailed shape).
    const order = this.order;
    order.length = 0;
    for (const walker of this.world.walkers) {
      if (!walker.active) continue;
      const x = walker.prevPos.x + (walker.pos.x - walker.prevPos.x) * alpha;
      const y = walker.prevPos.y + (walker.pos.y - walker.prevPos.y) * alpha;
      this.sphere.center.set(x, 1, -y);
      this.sphere.radius = BOUNDS;
      if (!this.frustum.intersectsSphere(this.sphere)) continue;
      const distance = this.sphere.center.distanceTo(eye);
      if (distance > DRAW_DISTANCE) continue;
      order.push({ walker, distance });
    }
    order.sort((a, b) => a.distance - b.distance);

    let nearCount = 0;
    let farCount = 0;
    order.forEach(({ walker, distance }, k) => {
      const near = distance < NEAR_DISTANCE && nearCount < MAX_NEAR;
      const batch = near ? this.near : this.far;
      const slot = near ? nearCount++ : farCount++;
      this.write(batch, slot, walker, alpha, time);
      this.shadows.setMatrixAt(k, this.shadowMatrix(walker, alpha));
    });
    for (const [batch, count] of [
      [this.near, nearCount],
      [this.far, farCount],
    ] as const) {
      batch.mesh.count = count;
      batch.mesh.instanceMatrix.needsUpdate = true;
      for (const attribute of Object.values(batch.attributes)) attribute.needsUpdate = true;
    }
    this.shadows.count = order.length;
    this.shadows.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const batch of [this.near, this.far]) {
      batch.mesh.geometry.dispose();
      batch.mesh.dispose();
    }
    this.material.dispose();
    this.shadows.geometry.dispose();
    this.shadowMaterial.alphaMap?.dispose();
    this.shadowMaterial.dispose();
    this.shadows.dispose();
  }

  private batch(geometry: THREE.BufferGeometry, capacity: number): Batch {
    const attributes = {} as Record<AttributeName, THREE.InstancedBufferAttribute>;
    for (const [name, size] of Object.entries(ATTRIBUTES) as Array<[AttributeName, number]>) {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      attributes[name] = attribute;
    }
    const mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Instances move every frame; they're culled one by one in update() instead.
    mesh.frustumCulled = false;
    mesh.count = 0;
    return { mesh, attributes };
  }

  private lookOf(walker: Walker): Look {
    let look = this.looks[walker.id];
    if (!look || this.lookBits[walker.id] !== walker.look) {
      look = lookFor(walker.look, this.raining);
      this.looks[walker.id] = look;
      this.lookBits[walker.id] = walker.look;
    }
    return look;
  }

  private write(batch: Batch, slot: number, walker: Walker, alpha: number, time: number): void {
    const look = this.lookOf(walker);
    const x = walker.prevPos.x + (walker.pos.x - walker.prevPos.x) * alpha;
    const y = walker.prevPos.y + (walker.pos.y - walker.prevPos.y) * alpha;
    const h = walker.prevHeight + (walker.height - walker.prevHeight) * alpha;
    let turn = walker.heading - walker.prevHeading;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    const heading = walker.prevHeading + turn * alpha;
    const size = walker.size * look.height;
    this.position.set(...toWorld({ x, y }, h));
    this.rotation.setFromAxisAngle(this.up, yawFromHeading(heading));
    this.scale.setScalar(size);
    batch.mesh.setMatrixAt(slot, this.matrix.compose(this.position, this.rotation, this.scale));

    const a = batch.attributes;
    this.setColor(a.aSkin, slot, look.skin);
    this.setColor(a.aHair, slot, look.hairColor);
    this.setColor(a.aTop, slot, look.topColor);
    this.setColor(a.aBottom, slot, look.bottomColor);
    this.setColor(a.aAccent, slot, look.accent);
    a.aStyle.setXYZW(slot, look.hair, look.top, look.bottom, look.extras);
    a.aBody.setXYZW(slot, look.fem, look.girth, look.pattern, look.shoeTone);
    const walked = walker.prevWalked + (walker.walked - walker.prevWalked) * alpha;
    const phase = ((walked / (STRIDE * size)) % 1) * Math.PI * 2;
    const amp = Math.min(1, walker.speed / 1.1);
    a.aWalk.setXYZW(slot, phase, amp, time + walker.id * 7.31, 0);
  }

  private setColor(attribute: THREE.InstancedBufferAttribute, slot: number, hex: string): void {
    // Colour.set reads hex as sRGB and stores the linear values the shader works in.
    this.color.set(hex);
    attribute.setXYZ(slot, this.color.r, this.color.g, this.color.b);
  }

  private shadowMatrix(walker: Walker, alpha: number): THREE.Matrix4 {
    const x = walker.prevPos.x + (walker.pos.x - walker.prevPos.x) * alpha;
    const y = walker.prevPos.y + (walker.pos.y - walker.prevPos.y) * alpha;
    const h = walker.prevHeight + (walker.height - walker.prevHeight) * alpha;
    this.position.set(...toWorld({ x, y }, h + 0.012));
    this.rotation.setFromAxisAngle(this.up, yawFromHeading(walker.heading));
    this.scale.set(0.62, 1, 0.75);
    return this.matrix.compose(this.position, this.rotation, this.scale);
  }
}

/** A soft round spot: opaque in the middle, fading to nothing at the edge. */
function shadowTexture(): THREE.DataTexture {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = (i + 0.5) / size - 0.5;
      const dy = (j + 0.5) / size - 0.5;
      const d = Math.min(1, Math.hypot(dx, dy) * 2);
      const v = Math.round(255 * Math.pow(1 - d, 1.6));
      data.set([v, v, v, 255], (j * size + i) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
