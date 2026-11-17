import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { blinkerLit, type TurnSignal } from '../sim/vehicle/signals';
import { buildCarBody, buildWheel, type LampPair } from './cars/carBody';
import { createCarMaterial } from './cars/carMaterial';
import { beam, Parts, prism, type Paint, type V3 } from './cars/parts';
import { PLAYER_SHAPE } from './cars/shapes';

/**
 * The car you ride in: a modern sedan, outside and in. Car coordinates: forward is
 * −z, up is +y, right is +x, and the origin is on the road under the car. The driver
 * sits on the left (right-hand traffic).
 *
 * The body is the same kind of shape as the traffic's sedans (cars/carBody.ts). The
 * cabin is built to fit inside it: dashboard, a digital instrument cluster behind
 * the wheel, a large centre screen (the GPS), console, doors, pillars and roof.
 * Everything that doesn't move is glued into one mesh, so the whole cabin costs a
 * handful of draw calls.
 */

/** Where the driver's eyes are, in car coordinates. */
export const DRIVER_HEAD = new THREE.Vector3(-0.37, 1.22, 0.2);

/** The body shape is centred on its own middle; the car's origin sits further back. */
const BODY_SHIFT = -0.25;
const BODY_WIDTH = 1.82;
const BODY_PAINT = '#46678a';

/** Centre of the steering wheel, and how far its top leans away from the driver. */
const WHEEL_CENTRE: V3 = [DRIVER_HEAD.x, 0.91, -0.36];
const WHEEL_TILT = -0.36;
const WHEEL_RADIUS = 0.185;

/** The centre screen: its middle, its tilt (back, and turned toward the driver), its size. */
/**
 * Where the windshield's top edge (the roof header) is, front to back (car z, m).
 * Set back over the dashboard so the glass is tall: from the driver's eyes it sits
 * about 22° above straight ahead, near the top of the view.
 */
const HEADER_Z = -0.3;

const SCREEN_CENTRE: V3 = [0.06, 1.005, -0.59];
const SCREEN_TILT: V3 = [-0.15, -0.2, 0];
export const SCREEN_SIZE = { width: 0.34, height: 0.2125 };

const C = {
  dashTop: '#1b1d21',
  dash: '#26292e',
  dark: '#141518',
  piano: '#0a0b0d',
  leather: '#a2633c',
  metal: '#8b9097',
  seat: '#2a2c31',
  headliner: '#c4c2bd',
  pillar: '#a3a19c',
  carpet: '#111214',
  mirror: '#5d6a77',
};
/** The soft accent lighting: a calm cyan, steady (never animated). */
const AMBIENT = '#6fd3ff';

export interface Car {
  group: THREE.Group;
  /** The body. Always shown: from the driver's seat you see its bonnet and mirrors. */
  exterior: THREE.Group;
  /** Shown only from the driver's seat; from outside the dark glass hides it anyway. */
  cabin: THREE.Group;
  /** Put the GPS screen's mesh in here: it sits exactly on the centre screen. */
  gpsMount: THREE.Group;
  setSteering(angle: number): void;
  setSignal(signal: TurnSignal, time: number): void;
  /** Shows the speed on the instrument cluster (km/h). */
  setSpeed(kmh: number): void;
  /**
   * Turns the wheels: rolled forward for `distance` meters driven, front wheels
   * steered by `steer` radians (positive to the left).
   */
  setWheels(distance: number, steer: number): void;
  /** 0 (day) to 1 (night): the lamps and the cabin's accent lighting. */
  setNight(night: number): void;
  /** Outside views show the lit lamps and hide the cabin. */
  showOutside(outside: boolean): void;
  dispose(): void;
}

export function buildCar(): Car {
  const group = new THREE.Group();
  group.name = 'car';

  // --- Outside: the body, plus lamps that glow at night. ---
  const exterior = new THREE.Group();
  const build = buildCarBody({
    shape: PLAYER_SHAPE,
    width: BODY_WIDTH,
    paint: new THREE.Color(BODY_PAINT),
    wheelSides: 20,
    wheels: false,
    interior: false,
  });
  const body = new THREE.Mesh(build.geometry, createCarMaterial());
  body.position.z = BODY_SHIFT;
  body.castShadow = true;
  // Glass and the soft shadow underneath. Single-sided: from the driver's seat the
  // windows are seen from inside, where the windshield view handles the glass.
  const glass = new THREE.Mesh(build.overlay, createCarMaterial({ seeThrough: true }));
  glass.position.z = BODY_SHIFT;
  // Four wheels that roll with the distance driven, the front pair steering.
  const wheelGeometry = buildWheel(build.wheels.radius, 20);
  const wheelMaterial = createCarMaterial();
  const wheels = build.wheels.axles.flatMap((z, axle) =>
    [-1, 1].map((side) => {
      const steer = new THREE.Group();
      steer.position.set(side * build.wheels.x, build.wheels.radius, z + BODY_SHIFT);
      const roll = new THREE.Mesh(wheelGeometry, wheelMaterial);
      roll.castShadow = true;
      // Left wheels are turned half round, so their rims face out.
      roll.rotation.set(0, side < 0 ? Math.PI : 0, 0, 'YXZ');
      steer.add(roll);
      exterior.add(steer);
      return { steer, roll, side, front: axle === 0 };
    }),
  );
  const lampMaterials = {
    head: new THREE.MeshBasicMaterial({ color: '#000000' }),
    tail: new THREE.MeshBasicMaterial({ color: '#000000' }),
  };
  const lamps = new THREE.Group();
  lamps.add(
    lampMesh(build.head, -1, lampMaterials.head),
    lampMesh(build.tail, 1, lampMaterials.tail),
  );
  lamps.position.z = BODY_SHIFT;
  lamps.visible = false;
  exterior.add(body, glass, lamps);
  group.add(exterior);

  // --- Inside. ---
  const cabin = new THREE.Group();
  const matte = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#0b0d12' });
  // Darker toward the floor, where little light reaches.
  const interior = new THREE.Mesh(
    cabinParts().build((y) => 0.62 + 0.38 * THREE.MathUtils.smoothstep(y, 0.3, 0.95)),
    matte,
  );
  // Self-lit strips; they don't react to the sun, so they need their own material.
  const glowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
  const glow = new THREE.Mesh(ambientParts().build(), glowMaterial);
  cabin.add(interior, glow);

  // The steering wheel turns inside a tilted column.
  const column = new THREE.Group();
  column.position.set(...WHEEL_CENTRE);
  column.rotation.x = WHEEL_TILT;
  const wheel = new THREE.Mesh(steeringWheelParts().build(), matte);
  column.add(wheel);
  cabin.add(column);

  const cluster = new InstrumentCluster();
  cluster.mesh.position.set(DRIVER_HEAD.x, 0.932, -0.588);
  cluster.mesh.rotation.x = -0.22;
  cabin.add(cluster.mesh);

  const gpsMount = new THREE.Group();
  gpsMount.position.set(...SCREEN_CENTRE);
  gpsMount.rotation.set(...SCREEN_TILT, 'YXZ');
  cabin.add(gpsMount);
  group.add(cabin);

  let signal: TurnSignal = null;
  let blink = false;

  return {
    group,
    exterior,
    cabin,
    gpsMount,
    setSteering(angle) {
      wheel.rotation.z = angle;
    },
    setSpeed(kmh) {
      cluster.setSpeed(kmh);
    },
    setWheels(distance, steer) {
      const spin = (distance / build.wheels.radius) % (Math.PI * 2);
      for (const w of wheels) {
        // Rolling forward (toward −z) turns a wheel backward about its axle.
        w.roll.rotation.x = w.side < 0 ? spin : -spin;
        w.steer.rotation.y = w.front ? steer : 0;
      }
    },
    setSignal(next, time) {
      signal = next;
      blink = next !== null && blinkerLit(time);
      cluster.setArrows(blink && signal === 'left', blink && signal === 'right');
    },
    setNight(night) {
      // By day the strips are just pale trim; at night they glow softly.
      // Kept under the bloom threshold: a glow you notice, not one that glares.
      glowMaterial.color.setScalar(0.3 + 0.2 * night);
      // A trace of the screens' light on the cabin, so its shapes don't vanish at night.
      matte.emissiveIntensity = night;
      lampMaterials.head.color.set('#fff4d6').multiplyScalar(0.25 + 1.5 * night);
      lampMaterials.tail.color.set('#b01c1c').multiplyScalar(0.3 + 1.1 * night);
    },
    showOutside(outside) {
      cabin.visible = !outside;
      lamps.visible = outside;
    },
    dispose() {
      cluster.dispose();
      // Wheels share one shape and material: collect, then dispose each once.
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          geometries.add(obj.geometry);
          for (const m of [obj.material].flat()) materials.add(m as THREE.Material);
        }
      });
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

/** A pair of flat lamps over the lamp shapes on the body, for glowing at night. */
function lampMesh(pair: LampPair, facing: -1 | 1, material: THREE.Material): THREE.Mesh {
  const parts = new Parts();
  for (const side of [-1, 1]) {
    parts.add(new THREE.PlaneGeometry(pair.width, pair.height), '#ffffff', {
      at: [side * pair.x, pair.y, pair.z + facing * 0.02],
      rot: [0, facing < 0 ? Math.PI : 0, 0],
    });
  }
  return new THREE.Mesh(parts.build(), material);
}

const box = (w: number, h: number, d: number): THREE.BufferGeometry =>
  new THREE.BoxGeometry(w, h, d);

/** A box with softened edges: most cabin parts are moulded, not cut. */
const soft = (w: number, h: number, d: number, radius?: number): THREE.BufferGeometry =>
  new RoundedBoxGeometry(w, h, d, 2, radius ?? Math.min(w, h, d) * 0.3);

/** Everything in the cabin that doesn't move, as one set of parts. */
function cabinParts(): Parts {
  const parts = new Parts();
  const add = (g: THREE.BufferGeometry, paint: Paint, at: V3 = [0, 0, 0], rot?: V3): void => {
    parts.add(g, paint, rot ? { at, rot } : { at });
  };

  // Dashboard: one moulded panel across the car. Its outline, seen from the side:
  // a flat top under the windshield, a rounded brow, then a face that leans away.
  const dashOutline: Array<[number, number]> = [
    [-1.29, 0.5],
    [-0.86, 0.5],
    [-0.84, 0.6],
    [-0.68, 0.64],
    [-0.62, 0.74],
    [-0.598, 0.835],
    [-0.596, 0.85],
    [-0.6, 0.875],
    [-0.62, 0.888],
    [-0.66, 0.893],
    [-1.29, 0.9],
  ];
  add(prism(dashOutline, -0.8, 0.8, 'x'), (m, n) => {
    if (n.y > 0.6) return C.dashTop;
    // A band of leather across the face, under the brow.
    if (n.z > 0.3 && m.y > 0.74 && m.y < 0.835) return C.leather;
    return m.y >= 0.835 ? C.dashTop : C.dash;
  });

  // Instrument binnacle: a hood over the cluster, so the sun doesn't wash it out.
  const dx = DRIVER_HEAD.x;
  add(soft(0.4, 0.04, 0.22, 0.015), C.dashTop, [dx, 1.012, -0.67], [0.06, 0, 0]);
  add(box(0.38, 0.17, 0.05), C.piano, [dx, 0.93, -0.625], [-0.22, 0, 0]);
  for (const side of [-1, 1]) {
    add(soft(0.03, 0.15, 0.16, 0.012), C.dashTop, [dx + side * 0.19, 0.945, -0.655]);
  }
  // Steering column, with a stalk each side.
  add(soft(0.11, 0.1, 0.3, 0.03), C.dash, [dx, 0.855, -0.5], [WHEEL_TILT, 0, 0]);
  for (const side of [-1, 1]) {
    add(
      soft(0.13, 0.016, 0.022, 0.006),
      C.dark,
      [dx + side * 0.115, 0.875, -0.44],
      [0, 0, side * 0.25],
    );
  }

  // Centre screen: a thin slab with a gloss-black bezel, standing proud of the dash.
  const bezel = new THREE.Group();
  bezel.position.set(...SCREEN_CENTRE);
  bezel.rotation.set(...SCREEN_TILT, 'YXZ');
  bezel.updateMatrix();
  const slab = soft(SCREEN_SIZE.width + 0.022, SCREEN_SIZE.height + 0.022, 0.016, 0.006);
  slab.translate(0, 0, -0.0095).applyMatrix4(bezel.matrix);
  add(slab, C.piano);
  add(soft(0.1, 0.07, 0.05, 0.015), C.dark, [0.06, 0.915, -0.615]);

  // Air vents: dark slots with two bright slats, along the brow.
  for (const x of [-0.69, -0.13, 0.33, 0.69]) {
    add(box(0.12, 0.045, 0.012), C.piano, [x, 0.868, -0.594]);
    for (const y of [0.86, 0.876]) add(box(0.11, 0.004, 0.006), C.metal, [x, y, -0.588]);
  }

  // Centre console: runs back from the dash between the seats, ending in an armrest.
  const consoleOutline: Array<[number, number]> = [
    [-0.7, 0.3],
    [-0.66, 0.7],
    [-0.62, 0.74],
    [-0.5, 0.665],
    [-0.42, 0.64],
    [0.1, 0.63],
    [0.14, 0.71],
    [0.66, 0.71],
    [0.68, 0.3],
  ];
  add(prism(consoleOutline, -0.12, 0.16, 'x'), (m, n) => {
    if (n.y > 0.5 && m.z > 0.14) return C.leather; // armrest lid
    if (n.y > 0.5) return C.piano;
    return C.dash;
  });
  // Climate knobs on the slope, a stubby gear selector, two cup holders.
  for (const x of [-0.05, 0.02, 0.09]) {
    add(
      new THREE.CylinderGeometry(0.016, 0.016, 0.018, 12),
      C.metal,
      [x, 0.705, -0.555],
      [1.0, 0, 0],
    );
  }
  add(soft(0.05, 0.035, 0.085, 0.014), C.metal, [0.02, 0.652, -0.33]);
  for (const z of [-0.16, -0.06]) {
    add(new THREE.CylinderGeometry(0.038, 0.038, 0.01, 16), C.dark, [0.04, 0.638, z]);
  }

  // Doors: one long panel each side, with an armrest, a leather insert and a handle.
  for (const side of [-1, 1]) {
    const outline: Array<[number, number]> = [
      [0.69, 0.25],
      [0.69, 0.63],
      [0.645, 0.66],
      [0.645, 0.7],
      [0.7, 0.725],
      [0.715, 0.8],
      [0.735, 0.895],
      [0.775, 0.935],
      [0.9, 0.935],
      [0.9, 0.25],
    ];
    // The left door is the mirror image; listing it backwards keeps its faces outward.
    const mirrored = outline.map(([x, y]): [number, number] => [-x, y]).reverse();
    add(prism(side > 0 ? outline : mirrored, -1.2, 1.35, 'z'), (m, n) => {
      const inward = -side * n.x;
      if (n.y > 0.5 && m.y > 0.9) return C.dashTop; // window sill
      if (m.y > 0.64 && m.y < 0.72) return n.y > 0.3 ? C.leather : C.dark; // armrest
      if (inward > 0.5 && m.y > 0.725 && m.y < 0.8) return C.leather;
      return m.y > 0.8 ? C.dashTop : C.dash;
    });
    add(soft(0.012, 0.022, 0.13, 0.005), C.metal, [side * 0.708, 0.765, -0.42]);
    add(soft(0.05, 0.012, 0.16, 0.005), C.piano, [side * 0.672, 0.704, -0.3]);

    // Pillars and the roof rail above the windows. The windshield's top edge sits well
    // back (a panoramic screen), so the view takes in the tops of the towers.
    add(beam([side * 0.745, 0.9, -1.2], [side * 0.63, 1.43, HEADER_Z], 0.055, 0.07), C.pillar);
    add(beam([side * 0.79, 0.93, 0.2], [side * 0.665, 1.425, 0.2], 0.05, 0.13), C.pillar);
    add(beam([side * 0.79, 0.93, 1.25], [side * 0.655, 1.42, 0.88], 0.07, 0.2), C.pillar);
    add(beam([side * 0.65, 1.43, HEADER_Z], [side * 0.65, 1.425, 0.9], 0.06, 0.05), C.pillar);
  }

  // Roof lining, with a lip above the windshield.
  const liner = 1.42 - HEADER_Z;
  add(box(1.34, 0.03, liner), C.headliner, [0, 1.445, HEADER_Z + liner / 2]);
  add(soft(1.3, 0.03, 0.06, 0.01), C.pillar, [0, 1.43, HEADER_Z + 0.015]);
  // Rear-view mirror on a short stalk glued to the glass, where it always sat.
  add(box(0.02, 0.12, 0.02), C.dark, [0.02, 1.38, -0.565]);
  add(soft(0.25, 0.07, 0.03, 0.012), C.dark, [0.02, 1.315, -0.545], [0, -0.3, 0]);
  add(box(0.225, 0.052, 0.004), C.mirror, [0.0255, 1.315, -0.5285], [0, -0.3, 0]);

  // Passenger seat, with leather centre panels.
  const px = 0.39;
  add(soft(0.5, 0.14, 0.5, 0.05), C.seat, [px, 0.47, 0.22]);
  add(soft(0.27, 0.03, 0.4, 0.012), C.leather, [px, 0.54, 0.2]);
  add(soft(0.48, 0.62, 0.13, 0.05), C.seat, [px, 0.84, 0.53], [0.2, 0, 0]);
  add(soft(0.26, 0.42, 0.03, 0.012), C.leather, [px, 0.82, 0.455], [0.2, 0, 0]);
  add(soft(0.24, 0.17, 0.09, 0.035), C.seat, [px, 1.215, 0.625], [0.2, 0, 0]);
  // Rear bench, parcel shelf and the back wall.
  add(soft(1.4, 0.16, 0.5, 0.05), C.seat, [0, 0.46, 1.1]);
  add(soft(1.4, 0.6, 0.14, 0.05), C.seat, [0, 0.8, 1.36], [0.25, 0, 0]);
  add(box(1.5, 0.03, 0.4), C.dark, [0, 0.99, 1.55]);
  // Floor and the wall under the dash.
  add(box(1.8, 0.02, 2.9), C.carpet, [0, 0.25, 0.2]);
  add(box(1.6, 0.3, 0.04), C.carpet, [0, 0.38, -1.0]);
  return parts;
}

/** The accent lighting: thin strips under the dash brow and along the doors. */
function ambientParts(): Parts {
  const parts = new Parts();
  parts.add(box(1.56, 0.006, 0.006), AMBIENT, { at: [0, 0.842, -0.593] });
  for (const side of [-1, 1]) {
    parts.add(box(0.006, 0.006, 1.1), AMBIENT, { at: [side * 0.713, 0.805, -0.6] });
  }
  for (const z of [-0.16, -0.06]) {
    parts.add(new THREE.TorusGeometry(0.039, 0.0025, 4, 20), AMBIENT, {
      at: [0.04, 0.644, z],
      rot: [Math.PI / 2, 0, 0],
    });
  }
  return parts;
}

/**
 * The steering wheel, facing +z: a thick leather rim, a rounded hub, two wide side
 * spokes with button pads and a slim lower spoke with a bright inlay.
 */
function steeringWheelParts(): Parts {
  const parts = new Parts();
  const leather = '#17181b';
  const pad = '#22242a';
  parts.add(new THREE.TorusGeometry(WHEEL_RADIUS, 0.021, 10, 44), leather);
  parts.add(soft(0.15, 0.105, 0.05, 0.03), pad, { at: [0, -0.008, -0.012] });
  parts.add(new THREE.CylinderGeometry(0.017, 0.017, 0.006, 16), C.metal, {
    at: [0, -0.005, 0.015],
    rot: [Math.PI / 2, 0, 0],
  });
  for (const side of [-1, 1]) {
    parts.add(soft(0.12, 0.05, 0.022, 0.009), leather, {
      at: [side * 0.117, 0.004, -0.014],
      rot: [0, 0, side * -0.1],
    });
    parts.add(soft(0.06, 0.034, 0.008, 0.003), C.piano, { at: [side * 0.11, 0.008, -0.001] });
    // Buttons: two small bright dots on each pad.
    for (const dxy of [-0.014, 0.014]) {
      parts.add(box(0.012, 0.012, 0.003), '#9aa3ad', { at: [side * 0.11 + dxy, 0.008, 0.004] });
    }
  }
  parts.add(soft(0.04, 0.12, 0.02, 0.008), leather, { at: [0, -0.115, -0.016] });
  parts.add(soft(0.022, 0.085, 0.006, 0.002), C.metal, { at: [0, -0.108, -0.005] });
  return parts;
}

/**
 * The instrument cluster behind the wheel: a screen with a round speedometer, the
 * speed as a big number, the turn arrows, and a charge gauge. Drawn on a canvas used
 * as a texture, redrawn only when something on it changes, and self-lit so it's
 * readable at night.
 */
class InstrumentCluster {
  readonly mesh: THREE.Mesh;
  private readonly canvas = document.createElement('canvas');
  private readonly texture: THREE.CanvasTexture;
  private speed = -1;
  private left = false;
  private right = false;

  constructor() {
    this.canvas.width = 768;
    this.canvas.height = 320;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.3, 0.125),
      new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false }),
    );
    this.setSpeed(0);
  }

  setSpeed(kmh: number): void {
    const value = Math.round(kmh);
    if (value === this.speed) return;
    this.speed = value;
    this.draw();
  }

  setArrows(left: boolean, right: boolean): void {
    if (left === this.left && right === this.right) return;
    this.left = left;
    this.right = right;
    this.draw();
  }

  dispose(): void {
    this.texture.dispose();
  }

  private draw(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const { width: w, height: h } = this.canvas;
    const background = ctx.createLinearGradient(0, 0, 0, h);
    background.addColorStop(0, '#06080c');
    background.addColorStop(1, '#0d121a');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);

    this.drawSpeedometer(ctx, 190, 172, 128);
    this.drawCharge(ctx, w - 190, 172, 128);

    // Middle: the turn arrows and a note that the car drives itself.
    this.drawArrow(ctx, w / 2 - 62, 62, -1, this.left);
    this.drawArrow(ctx, w / 2 + 62, 62, 1, this.right);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#35d6c4';
    ctx.font = '600 22px system-ui, sans-serif';
    ctx.fillText('SELF-DRIVING', w / 2, 150);
    ctx.fillStyle = '#7d8798';
    ctx.font = '500 20px system-ui, sans-serif';
    ctx.fillText('D', w / 2, 196);
    ctx.strokeStyle = '#2a3342';
    ctx.lineWidth = 2;
    ctx.strokeRect(w / 2 - 18, 178, 36, 36);
    this.texture.needsUpdate = true;
  }

  /** A dial from 0 to 160 km/h over three quarters of a circle, lit up to the speed. */
  private drawSpeedometer(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    const start = Math.PI * 0.75;
    const sweep = Math.PI * 1.5;
    const angleOf = (v: number): number => start + (Math.min(160, Math.max(0, v)) / 160) * sweep;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#1b2330';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, start + sweep);
    ctx.stroke();
    if (this.speed > 0) {
      const lit = ctx.createLinearGradient(cx - r, 0, cx + r, 0);
      lit.addColorStop(0, '#2bd4c0');
      lit.addColorStop(1, '#59e07a');
      ctx.strokeStyle = lit;
      ctx.beginPath();
      ctx.arc(cx, cy, r, start, angleOf(this.speed));
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '500 17px system-ui, sans-serif';
    for (let v = 0; v <= 160; v += 20) {
      const a = angleOf(v);
      ctx.strokeStyle = '#8f9aad';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 22), cy + Math.sin(a) * (r - 22));
      ctx.lineTo(cx + Math.cos(a) * (r - 11), cy + Math.sin(a) * (r - 11));
      ctx.stroke();
      ctx.fillStyle = '#7d8798';
      ctx.fillText(String(v), cx + Math.cos(a) * (r - 40), cy + Math.sin(a) * (r - 40));
    }
    ctx.fillStyle = '#f2f5f9';
    ctx.font = '600 68px system-ui, sans-serif';
    ctx.fillText(String(this.speed), cx, cy - 2);
    ctx.fillStyle = '#7d8798';
    ctx.font = '500 20px system-ui, sans-serif';
    ctx.fillText('km/h', cx, cy + 46);
  }

  /** The battery gauge: decoration that balances the speedometer. */
  private drawCharge(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    const start = Math.PI * 0.75;
    const sweep = Math.PI * 1.5;
    ctx.lineCap = 'round';
    ctx.lineWidth = 14;
    ctx.strokeStyle = '#1b2330';
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, start + sweep);
    ctx.stroke();
    ctx.strokeStyle = '#4f9dff';
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, start + sweep); // full charge
    ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f2f5f9';
    // A touch smaller than before, so the extra digit of "100%" sits well inside the ring.
    ctx.font = '600 46px system-ui, sans-serif';
    ctx.fillText('100%', cx, cy - 4);
    ctx.fillStyle = '#7d8798';
    ctx.font = '500 20px system-ui, sans-serif';
    ctx.fillText('500 km', cx, cy + 40);
  }

  private drawArrow(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    direction: 1 | -1,
    lit: boolean,
  ): void {
    ctx.fillStyle = lit ? '#3ddc62' : '#16261b';
    ctx.beginPath();
    ctx.moveTo(x + 26 * direction, y);
    ctx.lineTo(x, y - 22);
    ctx.lineTo(x, y - 9);
    ctx.lineTo(x - 22 * direction, y - 9);
    ctx.lineTo(x - 22 * direction, y + 9);
    ctx.lineTo(x, y + 9);
    ctx.lineTo(x, y + 22);
    ctx.closePath();
    ctx.fill();
  }
}
