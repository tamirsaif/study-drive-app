import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { toWorld } from '../../render/coords';
import { instanceModel, modelNamed, setInstance } from './assets';
import type { DriveLoop } from './driveLoop';
import { GlowSprites, type LightSource } from './glows';
import { MATERIALS } from './models';

/**
 * Other cars: they drive the same loop as the player's car, each a fixed time behind
 * the one in front (see DriveLoop), so they never collide and need no traffic logic.
 * Half are sedans, half vans; each type is one instanced model.
 */

const PAINT = ['#202226', '#d9dadc', '#8a8f96', '#0d0e10', '#6b1018', '#1c2a4a', '#2d5d5a'];
const HEAD = new THREE.Color('#fff1d6');
const TAIL = new THREE.Color('#ff1a26');

interface CarType {
  name: string;
  parts: THREE.InstancedMesh[];
  /** Height of the lights above the road, and half the car's length. */
  lightHeight: number;
  halfLength: number;
}

export class Traffic {
  readonly group = new THREE.Group();
  readonly glows: GlowSprites;
  private readonly types: CarType[];
  private readonly loop: DriveLoop;
  private readonly count: number;
  private readonly gap: number;
  private readonly matrix = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly tmp = new THREE.Vector3();

  constructor(loop: DriveLoop, props: GLTF, count: number) {
    this.loop = loop;
    this.count = count;
    // Spread evenly round the lap, leaving the player's own slot (offset 0) free.
    this.gap = loop.period / (count + 1);
    // Cars alternate sedan, van, sedan…, so sedans get the odd one out.
    const perType = (type: number) => Math.ceil((count - type) / 2);
    this.types = [
      { name: 'sedan', lightHeight: 0.73, halfLength: 2.26 },
      { name: 'van', lightHeight: 0.98, halfLength: 2.51 },
    ].map((t, type) => {
      const slots = Array.from({ length: perType(type) }, () => new THREE.Matrix4());
      return { ...t, parts: instanceModel(modelNamed(props, t.name), slots) };
    });
    const color = new THREE.Color();
    for (const type of this.types) {
      for (const mesh of type.parts) {
        this.group.add(mesh);
        // The paint is tinted per car; everything else keeps its own colour.
        if ((mesh.material as THREE.Material).name !== MATERIALS.carPaint) continue;
        for (let i = 0; i < mesh.count; i++)
          mesh.setColorAt(i, color.set(PAINT[(i * 3 + type.name.length) % PAINT.length] as string));
      }
    }
    const sources: LightSource[] = [];
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 2; k++)
        sources.push({ pos: new THREE.Vector3(), color: HEAD, size: 0.55 });
      for (let k = 0; k < 2; k++)
        sources.push({ pos: new THREE.Vector3(), color: TAIL, size: 0.35 });
    }
    this.glows = new GlowSprites(sources, 1.6);
    this.group.add(this.glows.mesh);
    this.group.name = 'traffic';
  }

  /** Places every car for clock time t (s). */
  update(t: number): void {
    for (let i = 0; i < this.count; i++) {
      const type = this.types[i % 2] as CarType;
      const pose = this.loop.poseAt(t - (i + 1) * this.gap);
      const [x, , z] = toWorld(pose.pos);
      // Models face +z; a sim heading h points the +z axis along h after turning h + PI/2.
      this.quat.setFromAxisAngle(this.up, pose.heading + Math.PI / 2);
      this.matrix.compose(this.tmp.set(x, 0, z), this.quat, this.one);
      setInstance(type.parts, Math.floor(i / 2), this.matrix);
      // Two headlights at the front, two tail lights at the back.
      for (let k = 0; k < 4; k++) {
        const front = k < 2;
        const side = k % 2 === 0 ? -0.62 : 0.62;
        const local = this.tmp.set(
          side,
          type.lightHeight,
          front ? type.halfLength + 0.1 : -type.halfLength - 0.1,
        );
        this.glows.set(i * 4 + k, local.applyMatrix4(this.matrix));
      }
    }
  }

  dispose(): void {
    this.glows.dispose();
    for (const type of this.types) for (const mesh of type.parts) mesh.dispose();
  }
}
