import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarShape, Station, Surface } from './shapes';

/**
 * Builds one car as a single shape: a smooth skin stretched over the stations in
 * shapes.ts, plus wheels, wheel arches, lamps, grille, mirrors and a number plate.
 *
 * Everything is one geometry so a car costs one draw call (or none extra, when many
 * cars are batched). Each corner carries its colour and two flags:
 * - `paint`: this part takes the car's own paint colour (bodywork), and
 * - `gloss`: how mirror-like it is (glass and paint shine, tyres don't).
 * carMaterial.ts reads both.
 */

interface Finish {
  color: THREE.Color;
  /** 1: tinted by each car's paint colour. */
  paint: number;
  gloss: number;
  /** See-through parts only: how opaque (0–1). */
  alpha?: number;
}

const finish = (hex: string, gloss: number, paint = 0, alpha?: number): Finish => ({
  color: new THREE.Color(hex),
  paint,
  gloss,
  alpha,
});

/** Tinted glass: you can make out the seats and the windows on the far side. */
const GLASS = finish('#141c24', 1, 0, 0.55);
/** The far-away box's windows, which have nothing behind them: solid. */
const SOLID_GLASS = finish('#0e1319', 1);
/** Inside the cabin, seen through the glass. */
const INTERIOR = finish('#1d1f23', 0);
const HEADLINER = finish('#4a4b4f', 0);
const SEAT = finish('#26272b', 0.05);
const TYRE = finish('#0f1012', 0);
const ARCH = finish('#060607', 0);
const UNDERBODY = finish('#0b0c0e', 0);
const CLADDING = finish('#1c1e21', 0.08);
const ALLOY = finish('#a3a7ad', 0.6);
const SPOKE_GAP = finish('#17181b', 0.1);
const GRILLE = finish('#0c0d0f', 0.15);
const CHROME = finish('#c9cdd2', 0.9);
const HEAD_LAMP = finish('#d5dadd', 0.9);
const TAIL_LAMP = finish('#6a1616', 0.7);
const PLATE = finish('#d9d8cf', 0.1);
const MIRROR = finish('#8fa0b0', 1);
const BED = finish('#17191c', 0.05);
const TRIM = finish('#08090a', 0.5);
/** The soft dark patch of road under a car, where little light reaches. */
const SHADOW_CORE = finish('#000000', 0, 0, 0.72);
const SHADOW_EDGE = finish('#000000', 0, 0, 0);
/** The soft shadow reaches this far (m) beyond the car's outline, fading out. */
const SHADOW_SPREAD = 0.45;
const TAXI_SIGN = finish('#f1e3a0', 0.2);

/** Small parts stand this far off the body (m), so they never flicker against it far away. */
const PROUD = 0.025;
/** Wheels stand slightly outside the body sides, like a real car's track width. */
const WHEEL_OUT = 0.03;
const TYRE_WIDTH = 0.23;

/** Where a pair of lamps sits, for the glowing lamps drawn over moving cars. */
export interface LampPair {
  /** Centre of the right-hand lamp (the left one mirrors it), in car coordinates. */
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
}

/** Where the wheels go, for wheels drawn on their own (so they can spin and steer). */
export interface WheelLayout {
  radius: number;
  /** z of the front and rear axle, in car coordinates (front is −z). */
  axles: [number, number];
  /** x of the middle of the right-hand tyres (the left ones mirror it). */
  x: number;
}

export interface CarBuild {
  /** The solid car: drawn with an ordinary, opaque material. */
  geometry: THREE.BufferGeometry;
  /**
   * The see-through parts: tinted windows and the soft shadow on the road. They need
   * a transparent material, so they are a separate shape. Colours carry an alpha.
   */
  overlay: THREE.BufferGeometry;
  head: LampPair;
  tail: LampPair;
  wheels: WheelLayout;
}

export interface CarBuildOptions {
  shape: CarShape;
  /** Full width of the body (m). */
  width: number;
  /** Bake this paint in. Without it the bodywork is left for each copy's own colour. */
  paint?: THREE.Color;
  /** Sides of each wheel: more is rounder (for the car you see up close). */
  wheelSides?: number;
  /** False: leave the wheels out (they are drawn separately, spinning). Arches stay. */
  wheels?: boolean;
  /** False: no simple cabin behind the glass (the player's car has a real one). */
  interior?: boolean;
}

type V3 = [number, number, number];

/** Collects triangles, each corner with a normal, a colour and the two flags. */
class Skin {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];
  private readonly carMask: number[] = [];
  /** See-through skins store an alpha with each colour. */
  private readonly withAlpha: boolean;
  /** Where see-through parts go, when this skin is the solid one. */
  private readonly seeThrough: Skin | null;

  constructor(withAlpha = false, seeThrough: Skin | null = null) {
    this.withAlpha = withAlpha;
    this.seeThrough = seeThrough;
  }

  /** A triangle with its own corner normals (for smooth surfaces). */
  smooth(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3, f: Finish): void {
    if (f.alpha !== undefined && this.seeThrough) {
      this.seeThrough.smooth(a, b, c, na, nb, nc, f);
      return;
    }
    this.smoothCorners([a, b, c], [na, nb, nc], [f, f, f]);
  }

  /** A triangle whose corners may each have their own finish (for fading edges). */
  smoothCorners(p: [V3, V3, V3], n: [V3, V3, V3], f: [Finish, Finish, Finish]): void {
    for (let i = 0; i < 3; i++) {
      const fi = f[i] as Finish;
      this.position.push(...(p[i] as V3));
      this.normal.push(...(n[i] as V3));
      this.color.push(fi.color.r, fi.color.g, fi.color.b);
      if (this.withAlpha) this.color.push(fi.alpha ?? 1);
      this.carMask.push(fi.paint, fi.gloss);
    }
  }

  /** A flat triangle, turned so its front faces along `facing`. */
  flat(a: V3, b: V3, c: V3, facing: V3, f: Finish): void {
    const n = faceNormal(a, b, c);
    const flip = n[0] * facing[0] + n[1] * facing[1] + n[2] * facing[2] < 0;
    const m: V3 = flip ? [-n[0], -n[1], -n[2]] : n;
    if (flip) this.smooth(a, c, b, m, m, m, f);
    else this.smooth(a, b, c, m, m, m, f);
  }

  /** A flat four-sided patch (corners in order round the edge). */
  quad(a: V3, b: V3, c: V3, d: V3, facing: V3, f: Finish): void {
    this.flat(a, b, c, facing, f);
    this.flat(a, c, d, facing, f);
  }

  /** A box, given its centre and size. */
  box(centre: V3, size: V3, f: Finish): void {
    const [cx, cy, cz] = centre;
    const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
    const corner = (sx: number, sy: number, sz: number): V3 => [
      cx + sx * hx,
      cy + sy * hy,
      cz + sz * hz,
    ];
    for (const s of [-1, 1]) {
      this.quad(
        corner(s, -1, -1),
        corner(s, 1, -1),
        corner(s, 1, 1),
        corner(s, -1, 1),
        [s, 0, 0],
        f,
      );
      this.quad(
        corner(-1, s, -1),
        corner(1, s, -1),
        corner(1, s, 1),
        corner(-1, s, 1),
        [0, s, 0],
        f,
      );
      this.quad(
        corner(-1, -1, s),
        corner(1, -1, s),
        corner(1, 1, s),
        corner(-1, 1, s),
        [0, 0, s],
        f,
      );
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, this.withAlpha ? 4 : 3));
    g.setAttribute('carMask', new THREE.Float32BufferAttribute(this.carMask, 2));
    // Share identical corners between triangles: about a third of the memory.
    const merged = mergeVertices(g, 1e-4);
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    return merged;
  }
}

function faceNormal(a: V3, b: V3, c: V3): V3 {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const len = Math.hypot(...n) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
}

/** Points per half cross-section, from the middle of the floor up and over to the middle of the roof. */
const RING = 8;

/**
 * The right-hand half of the cross-section at a station, as RING points (x, y):
 * floor middle, sill bottom, sill top, shoulder, roof edge (outer and inner),
 * roof, roof middle.
 */
function ringAt(s: Station, half: number, floor: number): Array<[number, number]> {
  const hw = half * s.w;
  const railInner = half * (s.rail - 0.065);
  const middle = s.top - (s.bed ?? 0);
  return [
    [0, floor],
    [hw * 0.88, floor],
    [hw, floor + 0.14],
    [hw * 0.985, s.belt],
    [half * s.rail, s.top - s.drop],
    [railInner, s.top - s.drop * 0.3],
    // An open bed drops straight down inside the rails; a roof just crowns gently.
    s.bed ? [railInner - 0.02, middle] : [half * s.rail * 0.45, s.top - 0.006],
    [0, middle],
  ];
}

export function buildCarBody({
  shape,
  width,
  paint,
  wheelSides = 10,
  wheels = true,
  interior = true,
}: CarBuildOptions): CarBuild {
  const overlay = new Skin(true);
  const skin = new Skin(false, overlay);
  const half = width / 2;
  const body: Finish = paint
    ? { color: paint, paint: 0, gloss: 0.55 }
    : { color: new THREE.Color(1, 1, 1), paint: 1, gloss: 0.55 };
  const { floor } = shape;
  const stations = withPillars(shape);
  const first = stations[0] as Station;
  const last = stations[stations.length - 1] as Station;
  const surface = (kind: Surface): Finish =>
    kind === 'glass' ? GLASS : kind === 'bed' ? BED : kind === 'trim' ? TRIM : body;

  // --- The skin: a grid of points (stations × ring), with smoothed normals. ---
  const grid: V3[][] = stations.map((s) => ringAt(s, half, floor).map(([x, y]): V3 => [x, y, s.z]));
  const normals: V3[][] = grid.map((ring) => ring.map((): V3 => [0, 0, 0]));
  const at = (i: number, j: number): V3 => (grid[i] as V3[])[j] as V3;
  const normalAt = (i: number, j: number): V3 => (normals[i] as V3[])[j] as V3;
  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < RING - 1; j++) {
      // Each patch adds its facing direction to its four corners; the sum is the smooth normal.
      const n = faceNormal(at(i, j), at(i, j + 1), at(i + 1, j + 1));
      const m = faceNormal(at(i, j), at(i + 1, j + 1), at(i + 1, j));
      for (const [ci, cj] of [
        [i, j],
        [i, j + 1],
        [i + 1, j + 1],
        [i + 1, j],
      ] as const) {
        const target = normalAt(ci, cj);
        for (let k = 0; k < 3; k++)
          target[k] = (target[k] as number) + (n[k] as number) + (m[k] as number);
      }
    }
  }
  for (const ring of normals) {
    ring.forEach((n, j) => {
      // On the centre line the two halves meet, so the normal can't lean sideways.
      if (j === 0 || j === RING - 1) n[0] = 0;
      const len = Math.hypot(...n) || 1;
      n[0] /= len;
      n[1] /= len;
      n[2] /= len;
    });
  }
  const mirror = (v: V3): V3 => [-v[0], v[1], v[2]];
  for (let i = 0; i < stations.length - 1; i++) {
    const s = stations[i] as Station;
    // Strips from the floor up: underbody, sill, door, windows, roof edge, roof (two strips).
    const strips: Finish[] = [
      UNDERBODY,
      shape.cladding ? CLADDING : body,
      body,
      surface(s.side),
      body,
      surface(s.roof),
      surface(s.roof),
    ];
    // The underbody strip (j = 0) is left out: the dark patch on the road hides it.
    for (let j = 1; j < RING - 1; j++) {
      const f = strips[j] as Finish;
      const [a, b, c, d] = [at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)];
      const [na, nb, nc, nd] = [
        normalAt(i, j),
        normalAt(i, j + 1),
        normalAt(i + 1, j + 1),
        normalAt(i + 1, j),
      ];
      skin.smooth(a, b, c, na, nb, nc, f);
      skin.smooth(a, c, d, na, nc, nd, f);
      // The left half is the mirror image, wound the other way round.
      skin.smooth(mirror(a), mirror(c), mirror(b), mirror(na), mirror(nc), mirror(nb), f);
      skin.smooth(mirror(a), mirror(d), mirror(c), mirror(na), mirror(nd), mirror(nc), f);
    }
  }

  // --- Nose and tail: flat faces closing the two ends. ---
  const cap = (index: number, facing: -1 | 1): void => {
    const ring = grid[index] as V3[];
    const outline = [
      ...ring,
      ...ring
        .slice(1, RING - 1)
        .reverse()
        .map(mirror),
    ];
    const s = stations[index] as Station;
    const centre: V3 = [0, (floor + s.top) / 2, s.z];
    outline.forEach((p, k) => {
      skin.flat(centre, p, outline[(k + 1) % outline.length] as V3, [0, 0, facing], body);
    });
  };
  cap(0, -1);
  cap(stations.length - 1, 1);

  /** A flat patch on the nose (facing −1) or tail (+1), standing just off the body. */
  const badge = (
    x: number,
    y: number,
    w: number,
    h: number,
    facing: -1 | 1,
    f: Finish,
    proud = PROUD,
  ): void => {
    const z = (facing < 0 ? first.z : last.z) + facing * proud;
    skin.quad(
      [x - w / 2, y - h / 2, z],
      [x + w / 2, y - h / 2, z],
      [x + w / 2, y + h / 2, z],
      [x - w / 2, y + h / 2, z],
      [0, 0, facing],
      f,
    );
  };

  // --- Lamps: slim and wide, set into the corners. ---
  const tall = shape.grille >= 0.3;
  const lampHeight = tall ? 0.14 : 0.09;
  const lampsOn = (s: Station, y: number, facing: -1 | 1): LampPair => {
    const capHalf = half * s.w;
    return {
      x: capHalf * 0.72,
      y,
      z: s.z + facing * PROUD,
      width: capHalf * 0.42,
      height: lampHeight,
    };
  };
  const head = lampsOn(first, first.belt - lampHeight / 2 - 0.005, -1);
  const tail = lampsOn(last, last.belt - lampHeight / 2 + 0.015, 1);
  for (const side of [-1, 1]) {
    badge(side * head.x, head.y, head.width, head.height, -1, HEAD_LAMP);
    badge(side * tail.x, tail.y, tail.width, tail.height, 1, TAIL_LAMP);
  }

  // --- Grille, lower air intake and rear number plate. ---
  const capHalf = half * first.w;
  const grilleTop = head.y + lampHeight / 2;
  const grilleY = grilleTop - shape.grille / 2;
  if (shape.chromeGrille) {
    badge(0, grilleY, capHalf * 0.98, shape.grille + 0.04, -1, CHROME, PROUD * 0.6);
  }
  badge(0, grilleY, capHalf * 0.9, shape.grille, -1, GRILLE);
  const intakeY = floor + 0.13;
  if (grilleY - shape.grille / 2 > intakeY + 0.1) {
    badge(0, intakeY, capHalf * 1.3, 0.11, -1, GRILLE);
  }
  badge(0, Math.max(floor + 0.24, tail.y - 0.2), 0.32, 0.11, 1, PLATE);
  // A dark lower edge to the rear bumper.
  badge(0, floor + 0.07, half * last.w * 1.6, 0.13, 1, CLADDING);
  if (shape.rearDoorGlass) {
    for (const side of [-1, 1])
      badge(side * half * 0.4, last.top - 0.55, half * 0.6, 0.5, 1, GLASS);
  }

  // --- Door mirrors, just behind the bottom of the windshield. ---
  const cowl = stations.find((s) => s.roof === 'glass') ?? first;
  for (const side of [-1, 1]) {
    const x = side * (half + 0.08);
    const y = cowl.belt + 0.08;
    const z = cowl.z + 0.16;
    skin.box([x, y, z], [0.2, 0.1, 0.07], body);
    skin.quad(
      [x - 0.075, y - 0.035, z + 0.047],
      [x + 0.075, y - 0.035, z + 0.047],
      [x + 0.075, y + 0.035, z + 0.047],
      [x - 0.075, y + 0.035, z + 0.047],
      [0, 0, 1],
      MIRROR,
    );
  }

  // --- Roof extras. ---
  const cabin = stations.filter((s) => s.top - s.belt > 0.3);
  if (shape.roofRails && cabin.length >= 2) {
    const front = cabin[0] as Station;
    const back = cabin[cabin.length - 1] as Station;
    const y = Math.min(front.top, back.top) - 0.01;
    for (const side of [-1, 1]) {
      skin.box(
        [side * half * (front.rail - 0.05), y, (front.z + back.z) / 2 + 0.1],
        [0.03, 0.035, back.z - front.z - 0.5],
        CLADDING,
      );
    }
  }
  if (shape.taxiSign) {
    const peak = stations.reduce((a, b) => (b.top > a.top ? b : a));
    skin.box([0, peak.top + 0.05, peak.z - 0.1], [0.44, 0.11, 0.16], TAXI_SIGN);
  }

  // --- Wheels and the dark arches behind them. ---
  for (const z of shape.axles) {
    for (const side of [-1, 1]) {
      addArch(skin, side, z, shape.wheelRadius, half, floor);
      if (wheels) addWheel(skin, side, z, shape.wheelRadius, half, wheelSides);
    }
  }

  addDoorGaps(skin, shape, half);
  if (interior) addInterior(skin, stations, half, floor);
  addGroundShadow(overlay, half, first.z, last.z);
  return {
    geometry: skin.build(),
    overlay: overlay.build(),
    head,
    tail,
    wheels: {
      radius: shape.wheelRadius,
      axles: shape.axles,
      x: half + WHEEL_OUT - TYRE_WIDTH / 2,
    },
  };
}

/**
 * A wheel on its own, for drawing separately: centred on its axle, which runs along
 * x, with the outer face toward +x. Mirror it (turn it half round) for the left side.
 */
export function buildWheel(radius: number, sides: number): THREE.BufferGeometry {
  const skin = new Skin();
  addWheel(skin, 1, 0, radius, TYRE_WIDTH / 2 - WHEEL_OUT, sides);
  const g = skin.build();
  // addWheel stands the wheel on the road; centre it on its axle instead.
  g.translate(0, -radius, 0);
  g.computeBoundingSphere();
  return g;
}

/**
 * What you see of the cabin through the tinted glass: dark door panels up to the
 * window line, a pale headliner, the dashboard, and the seats as one block per row.
 * About thirty triangles: hundreds of parked cars carry this, so it stays lean. The
 * door panels stop at the windows, so you still see out through the far side.
 */
function addInterior(skin: Skin, stations: Station[], half: number, floor: number): void {
  const cabin = stations.filter((s) => s.top - s.belt > 0.3);
  if (cabin.length < 2) return;
  const front = (cabin[0] as Station).z;
  const back = (cabin[cabin.length - 1] as Station).z;
  const belt = Math.min(...cabin.map((s) => s.belt));
  const roof = Math.min(...cabin.map((s) => s.top)) - 0.07;
  const inner = half * 0.86;
  const bottom = floor + 0.25;
  // Door panels and the parcel shelf behind the rear seats, facing into the cabin.
  for (const side of [-1, 1]) {
    const x = side * inner;
    skin.quad(
      [x, bottom, front],
      [x, bottom, back],
      [x, belt, back],
      [x, belt, front],
      [-side, 0, 0],
      INTERIOR,
    );
  }
  skin.quad(
    [-inner, bottom, back],
    [inner, bottom, back],
    [inner, belt, back],
    [-inner, belt, back],
    [0, 0, -1],
    INTERIOR,
  );
  // Headliner, and the top of the dashboard under the windshield.
  skin.quad(
    [-inner, roof, front],
    [inner, roof, front],
    [inner, roof, back],
    [-inner, roof, back],
    [0, -1, 0],
    HEADLINER,
  );
  skin.quad(
    [-inner, belt, front],
    [inner, belt, front],
    [inner, belt, front + 0.45],
    [-inner, belt, front + 0.45],
    [0, 1, 0],
    INTERIOR,
  );
  // One block per row of seats, up to about head height.
  const length = back - front;
  if (length < 1.2) return;
  const seatTop = Math.min(roof - 0.12, belt + 0.38);
  const rows = length > 1.9 ? [0.5, 0.82] : [0.55];
  for (const share of rows) {
    skin.box(
      [0, (bottom + seatTop) / 2, front + length * share],
      [inner * 1.85, seatTop - bottom, 0.16],
      SEAT,
    );
  }
}

/**
 * A far-away car: a painted box with a glass box on top, about a twentieth of the
 * triangles. Beyond roughly 150 m a car is a couple of dozen pixels wide, and the
 * two are hard to tell apart.
 */
export function buildFarCar({ shape, width }: CarBuildOptions): {
  geometry: THREE.BufferGeometry;
  overlay: THREE.BufferGeometry;
} {
  const skin = new Skin();
  const overlay = new Skin(true);
  const body: Finish = { color: new THREE.Color(1, 1, 1), paint: 1, gloss: 0.55 };
  const { stations, floor } = shape;
  const first = stations[0] as Station;
  const last = stations[stations.length - 1] as Station;
  const cabin = stations.filter((s) => s.top - s.belt > 0.3);
  const belt = Math.max(...stations.map((s) => s.belt));
  skin.box(
    [0, (floor + belt) / 2, (first.z + last.z) / 2],
    [width, belt - floor, last.z - first.z],
    body,
  );
  if (cabin.length >= 2) {
    const front = cabin[0] as Station;
    const back = cabin[cabin.length - 1] as Station;
    const top = Math.max(...cabin.map((s) => s.top)) - 0.04;
    const [z0, z1] = [front.z - 0.35, back.z + 0.3];
    // A van's tall box is mostly bodywork; everything else is mostly windows.
    skin.box(
      [0, (belt + top) / 2, (z0 + z1) / 2],
      [width * 0.84, top - belt, z1 - z0],
      shape.rearDoorGlass ? body : SOLID_GLASS,
    );
  }
  addGroundShadow(overlay, width / 2, first.z, last.z);
  return { geometry: skin.build(), overlay: overlay.build() };
}

/**
 * The soft shadow on the road under a car: darkest right underneath, fading out
 * just past its outline. Without it cars seem to float; with a hard-edged patch
 * they look like they're parked on a black mat.
 */
function addGroundShadow(skin: Skin, half: number, front: number, back: number): void {
  const y = 0.035;
  const up: V3 = [0, 1, 0];
  // The core is a little inside the outline; the edge a little outside it.
  const core = { x: half - 0.15, z0: front + 0.35, z1: back - 0.35 };
  const edge = { x: half + SHADOW_SPREAD, z0: front - SHADOW_SPREAD, z1: back + SHADOW_SPREAD };
  const ring = (r: { x: number; z0: number; z1: number }): V3[] => [
    [-r.x, y, r.z0],
    [r.x, y, r.z0],
    [r.x, y, r.z1],
    [-r.x, y, r.z1],
  ];
  const inner = ring(core);
  const outer = ring(edge);
  const tri = (a: V3, b: V3, c: V3, fa: Finish, fb: Finish, fc: Finish): void => {
    // Wound to face up (counter-clockwise seen from above, where −z is "up the page").
    skin.smoothCorners([a, c, b], [up, up, up], [fa, fc, fb]);
  };
  tri(inner[0] as V3, inner[1] as V3, inner[2] as V3, SHADOW_CORE, SHADOW_CORE, SHADOW_CORE);
  tri(inner[0] as V3, inner[2] as V3, inner[3] as V3, SHADOW_CORE, SHADOW_CORE, SHADOW_CORE);
  for (let k = 0; k < 4; k++) {
    const i0 = inner[k] as V3;
    const i1 = inner[(k + 1) % 4] as V3;
    const o0 = outer[k] as V3;
    const o1 = outer[(k + 1) % 4] as V3;
    tri(i0, o0, o1, SHADOW_CORE, SHADOW_EDGE, SHADOW_EDGE);
    tri(i0, o1, i1, SHADOW_CORE, SHADOW_EDGE, SHADOW_CORE);
  }
}

/** The cross-section part-way between two stations. */
function blendStations(a: Station, b: Station, z: number): Station {
  const t = (z - a.z) / (b.z - a.z);
  const mix = (p: number, q: number): number => p + (q - p) * t;
  return {
    ...a,
    z,
    w: mix(a.w, b.w),
    belt: mix(a.belt, b.belt),
    top: mix(a.top, b.top),
    rail: mix(a.rail, b.rail),
    drop: mix(a.drop, b.drop),
  };
}

/**
 * Adds a black pillar across the side windows at each of the shape's pillar
 * positions, by slipping in two extra stations (blended from their neighbours) with
 * dark trim between them. Being part of the skin, a pillar can never flicker
 * against the glass.
 */
function withPillars(shape: CarShape): Station[] {
  const HALF_WIDTH = 0.045;
  const pillars = [...shape.pillars].sort((a, b) => a - b);
  const out: Station[] = [];
  shape.stations.forEach((s, i) => {
    out.push(s);
    const next = shape.stations[i + 1];
    // A pillar only shows where there are windows to split.
    if (!next || s.side !== 'glass') return;
    for (const z of pillars) {
      if (z - HALF_WIDTH <= s.z + 0.005 || z + HALF_WIDTH >= next.z - 0.005) continue;
      out.push(
        { ...blendStations(s, next, z - HALF_WIDTH), side: 'trim' },
        blendStations(s, next, z + HALF_WIDTH),
      );
    }
  });
  return out;
}

/**
 * The dark gaps around the doors: thin strips standing just off the body side, at
 * the front of the front door, between the doors, and at the back of the last one.
 * They are too thin to see from far away, which is also where they would flicker.
 */
function addDoorGaps(skin: Skin, shape: CarShape, half: number): void {
  const [frontAxle, rearAxle] = shape.axles;
  const gaps = [
    frontAxle + shape.wheelRadius + 0.16,
    ...shape.pillars.map((z) => z + 0.03),
    rearAxle - shape.wheelRadius - 0.14,
  ];
  const { stations, floor } = shape;
  for (const z of gaps) {
    const i = stations.findIndex((s, k) => s.z <= z && (stations[k + 1]?.z ?? -Infinity) > z);
    if (i < 0) continue;
    const ring = ringAt(
      blendStations(stations[i] as Station, stations[i + 1] as Station, z),
      half,
      floor,
    );
    const [sill, shoulder] = [ring[2] as [number, number], ring[3] as [number, number]];
    for (const side of [-1, 1]) {
      const at = (p: [number, number], dz: number): V3 => [side * (p[0] + 0.012), p[1], z + dz];
      skin.quad(
        at(sill, -0.008),
        at(sill, 0.008),
        at(shoulder, 0.008),
        at(shoulder, -0.008),
        [side, 0, 0],
        TRIM,
      );
    }
  }
}

/** One wheel: tyre and alloy rim with five spokes, standing on the road. */
function addWheel(
  skin: Skin,
  side: number,
  z: number,
  r: number,
  half: number,
  sides: number,
): void {
  const outer = side * (half + WHEEL_OUT);
  const inner = side * (half + WHEEL_OUT - TYRE_WIDTH);
  const out: V3 = [side, 0, 0];
  const point = (x: number, radius: number, angle: number): V3 => [
    x,
    r + Math.sin(angle) * radius,
    z + Math.cos(angle) * radius,
  ];
  for (let k = 0; k < sides; k++) {
    // Starting at the bottom puts a corner on the road, so the tyre touches it.
    const a0 = (k / sides) * Math.PI * 2 - Math.PI / 2;
    const a1 = ((k + 1) / sides) * Math.PI * 2 - Math.PI / 2;
    const n0: V3 = [0, Math.sin(a0), Math.cos(a0)];
    const n1: V3 = [0, Math.sin(a1), Math.cos(a1)];
    // Tread: rounded, so the normals point straight out from the axle.
    const [p0, p1, q1, q0] = [
      point(outer, r, a0),
      point(outer, r, a1),
      point(inner, r, a1),
      point(inner, r, a0),
    ];
    if (side < 0) {
      skin.smooth(p0, q0, q1, n0, n0, n1, TYRE);
      skin.smooth(p0, q1, p1, n0, n1, n1, TYRE);
    } else {
      skin.smooth(p0, q1, q0, n0, n1, n0, TYRE);
      skin.smooth(p0, p1, q1, n0, n1, n1, TYRE);
    }
    // Sidewall and rim, facing outward.
    skin.flat([outer, r, z], p0, p1, out, TYRE);
    const rimX = outer + side * 0.006;
    skin.flat([rimX, r, z], point(rimX, r * 0.66, a0), point(rimX, r * 0.66, a1), out, ALLOY);
  }
  // Five dark gaps between the spokes.
  const gapX = outer + side * 0.012;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.3;
    skin.flat(
      point(gapX, r * 0.2, a),
      point(gapX, r * 0.58, a - 0.4),
      point(gapX, r * 0.58, a + 0.4),
      out,
      SPOKE_GAP,
    );
  }
}

/** The wheel arch: a dark half-disc on the body side, a little bigger than the tyre. */
function addArch(
  skin: Skin,
  side: number,
  z: number,
  r: number,
  half: number,
  floor: number,
): void {
  const out: V3 = [side, 0, 0];
  const point = (x: number, radius: number, angle: number): V3 => [
    x,
    r + Math.sin(angle) * radius,
    z + Math.cos(angle) * radius,
  ];
  const archX = side * (half + WHEEL_OUT - 0.012);
  const archR = r + 0.045;
  const rim: V3[] = [[archX, floor, z + archR]];
  for (let k = 0; k <= 6; k++) rim.push(point(archX, archR, (k / 6) * Math.PI));
  rim.push([archX, floor, z - archR]);
  for (let k = 0; k < rim.length - 1; k++) {
    skin.flat([archX, r, z], rim[k] as V3, rim[k + 1] as V3, out, ARCH);
  }
}
