import * as THREE from 'three';
import type { City } from '../sim/city/generateCity';
import { add, at, endDirection, rightOf, scale, sub, type Vec2 } from '../sim/geometry';
import { halfWidth } from '../sim/roads/profiles';
import type { LightColor, Signal } from '../sim/traffic/signals';
import { toWorld, yawFromHeading } from './coords';

/**
 * Draws the traffic lights: for every approach to a signalised crossing, a pole on the
 * far right-hand corner with a signal head facing the oncoming cars (where a driver
 * waiting at the line looks). Poles, heads and lamps are three instanced meshes; each
 * frame only the lamp colours change, read from the simulation's lights.
 */

const POLE_HEIGHT = 4.9;
const HEAD_Y = 4.4;
const LAMP_SPACING = 0.33;
/** The pole stands this far beyond the curb (m). */
const CURB_GAP = 0.7;

/** Order of the lamps, top to bottom. */
const LAMPS: readonly LightColor[] = ['red', 'yellow', 'green'];
const LIT: Record<LightColor, THREE.Color> = {
  red: new THREE.Color('#ff3b2f'),
  yellow: new THREE.Color('#ffc21a'),
  green: new THREE.Color('#3dff86'),
};
const DARK: Record<LightColor, THREE.Color> = {
  red: new THREE.Color('#2e1212'),
  yellow: new THREE.Color('#2e2812'),
  green: new THREE.Color('#122e1c'),
};

interface Head {
  signal: number;
  edge: number;
}

export class TrafficLightsView {
  readonly group = new THREE.Group();
  private readonly heads: Head[] = [];
  private readonly lamps: THREE.InstancedMesh;
  private readonly meshes: THREE.InstancedMesh[];
  /** Last colour shown per head, so lamp colours are only rewritten on a change. */
  private readonly shown: Array<LightColor | null>;

  constructor(city: City, signals: readonly Signal[]) {
    this.group.name = 'trafficLights';
    const { graph } = city;
    const placements: Array<{ pos: Vec2; heading: number }> = [];
    signals.forEach((signal, index) => {
      const node = at(graph.nodes, signal.plan.node);
      for (const edgeId of [...signal.plan.groups[0], ...signal.plan.groups[1]]) {
        const edge = at(graph.edges, edgeId);
        const line = at(edge.centerline, edge.centerline.length - 1);
        const dir = endDirection(edge.centerline);
        // Mirror the stop line through the crossing to get the far side, then step out
        // to the right-hand curb.
        const far = add(node.pos, sub(node.pos, line));
        const pos = add(far, scale(rightOf(dir), halfWidth(edge.type) + CURB_GAP));
        // The head faces back toward the approaching cars.
        placements.push({ pos, heading: Math.atan2(-dir.y, -dir.x) });
        this.heads.push({ signal: index, edge: edgeId });
      }
    });

    const n = Math.max(1, placements.length);
    const pole = new THREE.CylinderGeometry(0.07, 0.09, POLE_HEIGHT, 6).translate(
      0,
      POLE_HEIGHT / 2,
      0,
    );
    const head = new THREE.BoxGeometry(0.4, 1.1, 0.3).translate(0, HEAD_Y, 0);
    const lamp = new THREE.BoxGeometry(0.24, 0.24, 0.06);
    const poles = new THREE.InstancedMesh(
      pole,
      new THREE.MeshLambertMaterial({ color: '#4a4f55' }),
      n,
    );
    const heads = new THREE.InstancedMesh(
      head,
      new THREE.MeshLambertMaterial({ color: '#23272b' }),
      n,
    );
    this.lamps = new THREE.InstancedMesh(lamp, new THREE.MeshBasicMaterial(), n * LAMPS.length);
    this.meshes = [poles, heads, this.lamps];

    const m = new THREE.Matrix4();
    const lampOffset = new THREE.Matrix4();
    placements.forEach(({ pos, heading }, i) => {
      m.makeRotationY(yawFromHeading(heading)).setPosition(...toWorld(pos));
      poles.setMatrixAt(i, m);
      heads.setMatrixAt(i, m);
      LAMPS.forEach((color, k) => {
        // Lamps sit on the head's front face (−z), red on top.
        lampOffset.makeTranslation(0, HEAD_Y + LAMP_SPACING * (1 - k), -0.17);
        this.lamps.setMatrixAt(i * LAMPS.length + k, m.clone().multiply(lampOffset));
        this.lamps.setColorAt(i * LAMPS.length + k, DARK[color]);
      });
    });
    poles.castShadow = true;
    for (const mesh of this.meshes) {
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
    this.shown = this.heads.map(() => null);
  }

  /** Shows each head's current colour. */
  update(signals: readonly Signal[]): void {
    let changed = false;
    this.heads.forEach((head, i) => {
      const color = at(signals, head.signal).colorFor(head.edge);
      if (this.shown[i] === color) return;
      this.shown[i] = color;
      changed = true;
      LAMPS.forEach((lamp, k) => {
        this.lamps.setColorAt(i * LAMPS.length + k, lamp === color ? LIT[lamp] : DARK[lamp]);
      });
    });
    if (changed && this.lamps.instanceColor) this.lamps.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }
}
