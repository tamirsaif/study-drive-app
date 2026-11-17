import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Stand, StandKind } from '../sim/city/stands';
import { toWorld, yawFromHeading } from './coords';

/**
 * Draws the street stands (src/sim/city/stands.ts): food carts under striped
 * umbrellas, a newsstand, flower and fruit stalls, café tables, bike racks and bins.
 *
 * Every kind has a detailed shape for up close and a few boxes for far away, all in
 * one THREE.BatchedMesh, so the whole city's stands cost one draw call. Their lit
 * parts (menu boards, kiosk windows, little bulbs) are a second batch with a plain
 * glowing material: dim paint by day, a warm steady glow at night. Nothing flickers.
 *
 * Each model is built facing −z (the street), standing on y = 0 at its middle.
 */

export interface StandsView {
  group: THREE.Group;
  setNight(night: number): void;
  /** Once a frame: far stands switch to their simple shape, very far ones hide. */
  update(camera: THREE.Vector3): void;
  dispose(): void;
}

/** Height of a lot's surface above the road (m): sidewalk plus the lot's paving. */
const LOT_TOP = 0.17;
/** Beyond this (m) a stand uses its simple shape... */
const NEAR_DISTANCE = 65;
/** ...and beyond this it isn't drawn at all (bins and bikes sooner). */
const DRAW_DISTANCE = 220;
const SMALL_DRAW_DISTANCE = 90;
/** Re-check distances only when the camera has moved this far (m). */
const RECHECK = 4;

const KINDS: readonly StandKind[] = [
  'hotdog',
  'coffee',
  'icecream',
  'pretzel',
  'news',
  'flowers',
  'fruit',
  'cafe',
  'bikes',
  'bin',
];

interface Shapes {
  body: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
}

export function buildStands(stands: readonly Stand[]): StandsView {
  const group = new THREE.Group();
  group.name = 'stands';
  const bodyMaterial = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const glowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });

  const near = new Map<StandKind, Shapes>();
  const far = new Map<StandKind, Shapes>();
  for (const kind of KINDS) {
    near.set(kind, modelFor(kind, false));
    far.set(kind, modelFor(kind, true));
  }
  const all = [...near.values(), ...far.values()];
  const body = batchOf(
    all.map((s) => s.body),
    stands.length,
    bodyMaterial,
  );
  const glow = batchOf(
    all.map((s) => s.glow),
    stands.length,
    glowMaterial,
  );
  group.add(body.mesh, glow.mesh);

  // Ids of each kind's near and far shape in both batches (same order in both).
  const nearId = (kind: StandKind): number => KINDS.indexOf(kind);
  const farId = (kind: StandKind): number => KINDS.length + KINDS.indexOf(kind);

  const matrix = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const instances = stands.map((s) => {
    const [x, , z] = toWorld(s.pos);
    matrix.compose(
      new THREE.Vector3(x, LOT_TOP, z),
      q.setFromAxisAngle(up, yawFromHeading(s.heading)),
      one,
    );
    const b = body.mesh.addInstance(body.ids[nearId(s.kind)] as number);
    const g = glow.mesh.addInstance(glow.ids[nearId(s.kind)] as number);
    body.mesh.setMatrixAt(b, matrix);
    glow.mesh.setMatrixAt(g, matrix);
    const small = s.kind === 'bin' || s.kind === 'bikes';
    return { stand: s, b, g, x, z, small, state: -1 };
  });

  let lastX = Infinity;
  let lastZ = Infinity;
  return {
    group,
    setNight(night) {
      // Painted signs by day; lit at night, bright enough for a soft bloom.
      glowMaterial.color.setScalar(0.62 + 1.1 * night);
    },
    update(camera) {
      if (Math.hypot(camera.x - lastX, camera.z - lastZ) < RECHECK) return;
      lastX = camera.x;
      lastZ = camera.z;
      for (const it of instances) {
        const d = Math.hypot(it.x - camera.x, it.z - camera.z);
        // 0 near, 1 far, 2 hidden.
        const state =
          d < NEAR_DISTANCE ? 0 : d < (it.small ? SMALL_DRAW_DISTANCE : DRAW_DISTANCE) ? 1 : 2;
        if (state === it.state) continue;
        it.state = state;
        const visible = state !== 2;
        body.mesh.setVisibleAt(it.b, visible);
        glow.mesh.setVisibleAt(it.g, visible);
        if (!visible) continue;
        const id = state === 0 ? nearId(it.stand.kind) : farId(it.stand.kind);
        body.mesh.setGeometryIdAt(it.b, body.ids[id] as number);
        glow.mesh.setGeometryIdAt(it.g, glow.ids[id] as number);
      }
    },
    dispose() {
      body.mesh.dispose();
      glow.mesh.dispose();
      bodyMaterial.dispose();
      glowMaterial.dispose();
      for (const s of all) {
        s.body.dispose();
        s.glow.dispose();
      }
    },
  };
}

function batchOf(
  shapes: THREE.BufferGeometry[],
  count: number,
  material: THREE.Material,
): { mesh: THREE.BatchedMesh; ids: number[] } {
  const vertices = shapes.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const mesh = new THREE.BatchedMesh(Math.max(1, count), Math.max(3, vertices), 0, material);
  mesh.sortObjects = false;
  const ids = shapes.map((g) => mesh.addGeometry(g));
  return { mesh, ids };
}

// -------------------------------------------------------------------------------------
// Models

/** Collects coloured parts and merges them into one body and one glow shape. */
class Model {
  private readonly body: THREE.BufferGeometry[] = [];
  private readonly glow: THREE.BufferGeometry[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly e = new THREE.Euler();
  private readonly q = new THREE.Quaternion();

  box(
    size: [number, number, number],
    at: [number, number, number],
    color: string,
    options: { glow?: boolean; tilt?: number; yaw?: number } = {},
  ): void {
    this.add(new THREE.BoxGeometry(...size), at, color, options);
  }

  /** An upright cylinder; `bottom` is the height of its base. */
  cylinder(
    radius: number,
    height: number,
    segments: number,
    at: [number, number, number],
    color: string,
    options: { glow?: boolean; top?: number; open?: boolean; axle?: 'x' | 'z' } = {},
  ): void {
    const g = new THREE.CylinderGeometry(
      options.top ?? radius,
      radius,
      height,
      segments,
      1,
      options.open ?? false,
    );
    // A wheel lies on its side, its axle along x or z.
    this.add(g, at, color, {
      glow: options.glow,
      tilt: options.axle === 'z' ? Math.PI / 2 : 0,
      roll: options.axle === 'x' ? Math.PI / 2 : 0,
    });
  }

  /** A shallow striped canopy (umbrella or parasol) with its rim at `rim` m high. */
  canopy(
    radius: number,
    rise: number,
    rim: number,
    x: number,
    z: number,
    a: string,
    b: string,
  ): void {
    const segments = 8;
    const g = new THREE.ConeGeometry(radius, rise, segments, 1, true).toNonIndexed();
    g.translate(x, rim + rise / 2, z);
    const pos = g.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const ca = new THREE.Color(a);
    const cb = new THREE.Color(b);
    for (let i = 0; i < pos.count; i += 3) {
      // Colour each panel by the angle of its middle: alternate stripes.
      let cx = 0;
      let cz = 0;
      for (let k = 0; k < 3; k++) {
        cx += pos.getX(i + k) - x;
        cz += pos.getZ(i + k) - z;
      }
      const panel = Math.floor(((Math.atan2(cz, cx) + Math.PI) / (2 * Math.PI)) * segments);
      const c = panel % 2 === 0 ? ca : cb;
      for (let k = 0; k < 3; k++) c.toArray(colors, (i + k) * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.body.push(g);
  }

  build(): Shapes {
    return { body: merge(this.body), glow: merge(this.glow) };
  }

  private add(
    g: THREE.BufferGeometry,
    at: [number, number, number],
    color: string,
    options: { glow?: boolean; tilt?: number; yaw?: number; roll?: number },
  ): void {
    this.e.set(options.tilt ?? 0, options.yaw ?? 0, options.roll ?? 0);
    this.m.compose(
      new THREE.Vector3(...at),
      this.q.setFromEuler(this.e),
      new THREE.Vector3(1, 1, 1),
    );
    const flat = g.toNonIndexed();
    g.dispose();
    flat.applyMatrix4(this.m);
    paint(flat, color);
    (options.glow ? this.glow : this.body).push(flat);
  }
}

function paint(g: THREE.BufferGeometry, color: string): void {
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(colors, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/** Merges parts into one shape (positions, normals, colours only). */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (parts.length === 0) {
    // An empty shape: one invisible triangle, so every kind has a glow entry.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Array(9).fill(0), 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(9).fill(0), 3));
    return g;
  }
  for (const p of parts) p.deleteAttribute('uv');
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

interface CartStyle {
  body: string;
  trim: string;
  stripes: [string, string];
  sign: string;
}

const CARTS: Record<'hotdog' | 'coffee' | 'icecream' | 'pretzel', CartStyle> = {
  hotdog: { body: '#b9bdc3', trim: '#7b8088', stripes: ['#c8352b', '#f2c230'], sign: '#ffcf5a' },
  coffee: { body: '#27473b', trim: '#1a2b25', stripes: ['#e9dcc0', '#27473b'], sign: '#ffe0b0' },
  icecream: { body: '#f3eee5', trim: '#d9a3b4', stripes: ['#f29bb5', '#fbf6ef'], sign: '#ffd2e2' },
  pretzel: { body: '#7a4f2e', trim: '#4e321d', stripes: ['#25406b', '#f1ece2'], sign: '#ffd28a' },
};

const WHEEL = '#26272b';
const METAL = '#8a8f96';
const WOOD = '#8a5f3a';
const BULB = '#ffd89a';

function modelFor(kind: StandKind, simple: boolean): Shapes {
  const m = new Model();
  switch (kind) {
    case 'hotdog':
    case 'coffee':
    case 'icecream':
    case 'pretzel':
      cart(m, CARTS[kind], kind, simple);
      break;
    case 'news':
      newsstand(m, simple);
      break;
    case 'flowers':
      stall(
        m,
        simple,
        ['#2f6a43', '#f3f0e6'],
        ['#e0436b', '#f5d04a', '#f7f3ea', '#9b59c9', '#ff8a3d', '#e85d8c'],
      );
      break;
    case 'fruit':
      stall(
        m,
        simple,
        ['#b8322c', '#f3f0e6'],
        ['#c7322a', '#f29a2e', '#f3d23f', '#7bb33a', '#6a2a5e', '#d9452f'],
      );
      break;
    case 'cafe':
      cafe(m, simple);
      break;
    case 'bikes':
      bikes(m, simple);
      break;
    case 'bin':
      m.cylinder(0.24, 0.9, 8, [0, 0.45, 0], '#2f4a3c');
      if (!simple) m.cylinder(0.26, 0.06, 8, [0, 0.93, 0], '#1f2f27');
      break;
  }
  return m.build();
}

/** A street food cart: a box on two wheels and two legs, under a striped umbrella. */
function cart(m: Model, s: CartStyle, kind: StandKind, simple: boolean): void {
  m.box([1.5, 0.85, 0.8], [0, 0.72, 0], s.body);
  m.canopy(1.15, 0.42, 2.35, 0, 0.05, ...s.stripes);
  m.box([0.9, 0.28, 0.02], [0, 0.85, -0.41], s.sign, { glow: true });
  if (simple) {
    m.box([0.05, 1.2, 0.05], [0, 1.75, 0.05], METAL);
    return;
  }
  // Counter, wheels, legs, push handle and the umbrella's pole.
  m.box([1.62, 0.05, 0.92], [0, 1.17, 0], s.trim);
  for (const z of [-0.44, 0.44]) {
    m.cylinder(0.3, 0.07, 10, [-0.45, 0.3, z], WHEEL, { axle: 'z' });
    m.box([0.05, 0.3, 0.05], [0.62, 0.15, z * 0.8], METAL);
  }
  m.box([0.05, 0.05, 0.75], [0.88, 1.0, 0], METAL);
  m.box([0.32, 0.05, 0.05], [0.76, 1.0, -0.36], METAL);
  m.box([0.32, 0.05, 0.05], [0.76, 1.0, 0.36], METAL);
  m.cylinder(0.025, 1.2, 6, [0, 1.78, 0.05], METAL, { open: true });
  // What's on top: a steamer, a coffee machine, a freezer lid, a glass case.
  if (kind === 'hotdog') {
    m.box([0.7, 0.16, 0.45], [-0.25, 1.28, 0.1], '#8f949b');
    m.box([0.2, 0.22, 0.2], [0.45, 1.3, 0.15], '#c23a2f');
    m.box([0.2, 0.22, 0.2], [0.45, 1.3, -0.12], '#e2b52e');
  } else if (kind === 'coffee') {
    m.box([0.45, 0.42, 0.38], [-0.3, 1.4, 0.15], '#2a2a2c');
    m.box([0.35, 0.12, 0.3], [0.3, 1.25, 0.1], '#c9b796');
  } else if (kind === 'icecream') {
    m.box([1.1, 0.08, 0.62], [0, 1.24, 0], '#d6e3ea');
  } else {
    m.box([0.9, 0.36, 0.5], [0, 1.38, 0.05], '#cfe2e8');
    m.box([0.8, 0.06, 0.42], [0, 1.27, 0.05], '#c08a4c');
  }
  // A few warm bulbs round the umbrella's rim.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    m.box([0.07, 0.07, 0.07], [Math.cos(a) * 1.0, 2.32, 0.05 + Math.sin(a) * 1.0], BULB, {
      glow: true,
    });
  }
}

/** A green newsstand: a booth with a lit hatch, magazine racks and a sign on the roof. */
function newsstand(m: Model, simple: boolean): void {
  const green = '#2f5d4a';
  m.box([2.2, 2.25, 1.4], [0, 1.125, 0.15], green);
  m.box([2.5, 0.12, 1.85], [0, 2.31, 0.05], '#24473a');
  m.box([1.7, 0.85, 0.02], [0, 1.45, -0.56], '#ffd9a0', { glow: true });
  m.box([2.1, 0.32, 0.04], [0, 2.55, -0.6], '#f3e7c4', { glow: true });
  if (simple) {
    m.box([2.0, 0.8, 0.3], [0, 0.45, -0.7], '#c9c2b0');
    return;
  }
  // The hatch's awning, tilted out over the counter.
  m.box([2.0, 0.04, 0.6], [0, 2.0, -0.82], '#1f3d31', { tilt: -0.35 });
  m.box([2.1, 0.06, 0.32], [0, 1.0, -0.72], '#3c3a36');
  // Racks of magazines and papers below the counter: rows of bright covers.
  const covers = ['#d9443b', '#f2c94c', '#3d7cc9', '#f4f1ea', '#e07ab0', '#56a36c'];
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 4; i++) {
      const color = covers[(row * 4 + i * 5) % covers.length] as string;
      // Leaning back against the rack.
      m.box([0.4, 0.22, 0.03], [-0.72 + i * 0.48, 0.3 + row * 0.24, -0.86 + row * 0.02], color, {
        tilt: 0.25,
      });
    }
  }
  m.box([2.0, 0.85, 0.06], [0, 0.42, -0.8], '#3c3a36');
}

/** A market stall: a table with tiers of goods under a striped awning on four poles. */
function stall(m: Model, simple: boolean, awning: [string, string], goods: string[]): void {
  // Skirted table with two stepped tiers on top.
  m.box([3.0, 0.8, 1.2], [0, 0.4, 0.1], awning[0]);
  m.box([2.8, 0.25, 0.5], [0, 0.92, 0.35], WOOD);
  // The awning: four stripes, sloping down toward the street.
  for (let i = 0; i < 4; i++) {
    m.box([0.8, 0.04, 1.7], [-1.2 + i * 0.8, 2.25, 0.05], awning[i % 2] as string, { tilt: -0.18 });
  }
  if (simple) {
    m.box([2.8, 0.18, 1.0], [0, 0.9, 0.05], goods[0] as string);
    return;
  }
  for (const x of [-1.45, 1.45]) {
    for (const z of [-0.75, 0.85]) {
      m.box([0.06, z < 0 ? 2.05 : 2.4, 0.06], [x, z < 0 ? 1.03 : 1.2, z], METAL);
    }
  }
  // Crates or buckets of goods on the table and the tier, colours side by side.
  for (let i = 0; i < 6; i++) {
    const x = -1.2 + i * 0.48;
    m.box([0.42, 0.14, 0.42], [x, 0.87, -0.25], goods[i] as string, { tilt: -0.2 });
    m.box([0.42, 0.16, 0.36], [x, 1.12, 0.35], goods[(i + 3) % 6] as string, { tilt: -0.2 });
  }
  // A small lit price board and two bulbs under the awning.
  m.box([0.7, 0.3, 0.03], [1.0, 1.75, -0.7], '#f7efd8', { glow: true });
  for (const x of [0.75, 1.25]) m.box([0.012, 0.3, 0.012], [x, 2.04, -0.7], METAL);
  for (const x of [-0.9, 0.3]) m.box([0.08, 0.08, 0.08], [x, 2.08, -0.5], BULB, { glow: true });
}

/** Two café tables with chairs under cream parasols, between two planters. */
function cafe(m: Model, simple: boolean): void {
  for (const x of [-1.2, 1.2]) {
    m.canopy(1.0, 0.35, 2.2, x, 0, '#efe6d2', '#d9cdb2');
    m.cylinder(0.4, 0.04, 10, [x, 0.74, 0], '#e6e2da');
    if (simple) continue;
    m.cylinder(0.025, 2.25, 6, [x, 1.12, 0], '#5c5a56', { open: true });
    // Two chairs facing each other across the table.
    for (const side of [-1, 1]) {
      const cx = x + side * 0.62;
      m.box([0.42, 0.04, 0.42], [cx, 0.46, 0], '#3e3a36');
      m.box([0.04, 0.45, 0.42], [cx + side * 0.2, 0.7, 0], '#3e3a36');
      m.box([0.04, 0.44, 0.04], [cx - side * 0.18, 0.22, 0.18], '#3e3a36');
      m.box([0.04, 0.44, 0.04], [cx - side * 0.18, 0.22, -0.18], '#3e3a36');
    }
    m.box([0.06, 0.06, 0.06], [x + 0.75, 2.18, -0.4], BULB, { glow: true });
  }
  if (simple) return;
  for (const x of [-2.15, 2.15]) {
    m.box([0.4, 0.5, 1.6], [x, 0.25, 0.2], '#6b6259');
    m.box([0.34, 0.3, 1.5], [x, 0.62, 0.2], '#3f7a3a');
  }
}

/** A bike rack with three bikes, each pushed in nose first. */
function bikes(m: Model, simple: boolean): void {
  m.box([2.8, 0.05, 0.08], [0, 0.03, 0.2], METAL);
  const colors = ['#b03a2e', '#2f5d8a', '#2b2b2e'];
  for (let i = 0; i < 3; i++) {
    const x = -0.9 + i * 0.9;
    const frame = colors[i] as string;
    if (simple) {
      m.box([0.06, 0.7, 1.6], [x, 0.4, 0.05], frame);
      continue;
    }
    m.box([0.05, 0.75, 0.05], [x + 0.3, 0.4, 0.2], METAL);
    for (const z of [-0.55, 0.5]) {
      m.cylinder(0.33, 0.04, 10, [x, 0.34, z], WHEEL, { axle: 'x', open: true });
    }
    // Frame: down tube, top tube, seat post, saddle, bars.
    m.box([0.04, 0.04, 0.85], [x, 0.62, -0.02], frame, { tilt: 0.35 });
    m.box([0.04, 0.04, 0.75], [x, 0.78, 0.0], frame);
    m.box([0.04, 0.5, 0.04], [x, 0.62, 0.3], frame);
    m.box([0.12, 0.05, 0.24], [x, 0.9, 0.3], '#1d1d1f');
    m.box([0.5, 0.04, 0.04], [x, 0.95, -0.42], '#1d1d1f');
  }
}
