import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Park, ParkFixture } from '../sim/city/parkPaths';
import { at, offsetPolyline, type Polyline } from '../sim/geometry';
import { LOT_TOP } from '../sim/roads/profiles';
import { toWorld, yawFromHeading } from './coords';

/**
 * Draws the footpaths in the parks and plazas (src/sim/city/parkPaths.ts): pale gravel
 * paths with a darker stone edge, round junctions, wooden benches, and post lamps with
 * a warm lantern that glows steadily at night.
 *
 * Each park is one shape in a THREE.BatchedMesh, so the whole city's paths, benches and
 * lamp posts are one draw call, and parks out of view are skipped. The lanterns are a
 * second batch with a plain glowing material.
 */

export interface ParkPathsView {
  group: THREE.Group;
  setNight(night: number): void;
  setWet(wet: number): void;
  /** Once a frame: parks far from the camera aren't drawn. */
  update(camera: THREE.Vector3): void;
  dispose(): void;
}

/** Paths sit just above the lot's surface; junction patches a hair higher still. */
const PATH_Y = LOT_TOP + 0.012;
const JUNCTION_Y = PATH_Y + 0.004;
/** The stone edge each side of a path (m). */
const EDGE = 0.18;
const GRAVEL = '#c9bb98';
const GRAVEL_EDGE = '#8d8270';
const STONE = '#d9d1c1';
const STONE_EDGE = '#9a907f';
const WOOD = '#8a5f3a';
const IRON = '#2c3035';
const LANTERN = '#ffd9a0';
const LAMP_HEIGHT = 3.6;
/** Parks further than this from the camera (m, to the nearest point of the park) are
 * skipped: their paths are too fine to see from there. */
const DRAW_DISTANCE = 350;
/** Re-check distances only when the camera has moved this far (m). */
const RECHECK = 10;

export function buildParkPaths(parks: readonly Park[]): ParkPathsView {
  const group = new THREE.Group();
  group.name = 'park-paths';
  const groundMaterial = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const glowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
  const batches: THREE.BatchedMesh[] = [];
  if (parks.length > 0) {
    const ground = batch(parks.map(parkShape), groundMaterial);
    ground.receiveShadow = true;
    const lanterns = batch(parks.map(lanternShape), glowMaterial);
    group.add(ground, lanterns);
    batches.push(ground, lanterns);
  }
  let lastX = Infinity;
  let lastZ = Infinity;
  return {
    group,
    setNight(night) {
      // Painted glass by day, a warm steady glow at night (bright enough for bloom).
      glowMaterial.color.setScalar(0.55 + 1.25 * night);
    },
    setWet(wet) {
      // Wet gravel and stone darken, like the rest of the ground.
      groundMaterial.color.setScalar(1 - 0.3 * wet);
    },
    update(camera) {
      if (Math.hypot(camera.x - lastX, camera.z - lastZ) < RECHECK) return;
      lastX = camera.x;
      lastZ = camera.z;
      // Instance i of each batch is park i (see batch()).
      parks.forEach((park, i) => {
        const x = camera.x;
        const y = -camera.z; // world z is −map y
        const dx = Math.max(park.lot.minX - x, 0, x - park.lot.maxX);
        const dy = Math.max(park.lot.minY - y, 0, y - park.lot.maxY);
        const visible = Math.hypot(dx, dy) < DRAW_DISTANCE;
        for (const b of batches) b.setVisibleAt(i, visible);
      });
    },
    dispose() {
      groundMaterial.dispose();
      glowMaterial.dispose();
      for (const child of group.children) (child as THREE.BatchedMesh).dispose();
    },
  };
}

/** One shape per park, each drawn once where it was built (world coordinates). */
function batch(shapes: THREE.BufferGeometry[], material: THREE.Material): THREE.BatchedMesh {
  const vertices = shapes.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const mesh = new THREE.BatchedMesh(shapes.length, Math.max(3, vertices), 0, material);
  mesh.sortObjects = false;
  const identity = new THREE.Matrix4();
  for (const g of shapes) {
    const id = mesh.addInstance(mesh.addGeometry(g));
    mesh.setMatrixAt(id, identity);
    g.dispose();
  }
  return mesh;
}

/** A park's paths, junctions, benches and lamp posts. */
function parkShape(park: Park): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const plaza = park.kind === 'plaza';
  const surface = plaza ? STONE : GRAVEL;
  const edge = plaza ? STONE_EDGE : GRAVEL_EDGE;
  const half = park.width / 2;
  for (const e of park.edges) {
    const line = straighten(e.points);
    parts.push(strip(line, -half, half, PATH_Y, surface));
    parts.push(strip(line, half, half + EDGE, PATH_Y, edge));
    parts.push(strip(line, -half - EDGE, -half, PATH_Y, edge));
  }
  // Round patches where paths meet cover the edges' ends, so junctions read as one.
  for (const n of park.nodes) {
    if (!n.entrance) parts.push(disc(n.pos, half + 0.05, JUNCTION_Y, surface));
  }
  for (const b of park.benches) parts.push(bench(b));
  for (const l of park.lamps) parts.push(lampPost(l));
  return merge(parts);
}

function lanternShape(park: Park): THREE.BufferGeometry {
  return merge(
    park.lamps.map((l) => {
      const g = new THREE.BoxGeometry(0.3, 0.42, 0.3).toNonIndexed();
      g.translate(0, LAMP_HEIGHT + 0.21, 0);
      return place(paint(g, LANTERN), l);
    }),
  );
}

/** Drops points in the middle of straight runs: a straight path needs only its ends. */
function straighten(points: Polyline): Polyline {
  if (points.length <= 2) return points;
  const out: Polyline = [at(points, 0)];
  for (let i = 1; i + 1 < points.length; i++) {
    const a = at(out, out.length - 1);
    const b = at(points, i);
    const c = at(points, i + 1);
    const turn = Math.abs(Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x));
    if (Math.min(turn, 2 * Math.PI - turn) > 0.02) out.push(b);
  }
  out.push(at(points, points.length - 1));
  return out;
}

/** A flat band from `a` to `b` meters right of the line, at height y. */
function strip(
  points: Polyline,
  a: number,
  b: number,
  y: number,
  color: string,
): THREE.BufferGeometry {
  const left = offsetPolyline(points, a);
  const right = offsetPolyline(points, b);
  const n = Math.min(left.length, right.length);
  const pos: number[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const l0 = toWorld(at(left, i), y);
    const l1 = toWorld(at(left, i + 1), y);
    const r0 = toWorld(at(right, i), y);
    const r1 = toWorld(at(right, i + 1), y);
    pos.push(...l0, ...r0, ...r1, ...l0, ...r1, ...l1);
  }
  return flat(pos, color);
}

function disc(
  center: { x: number; y: number },
  radius: number,
  y: number,
  color: string,
): THREE.BufferGeometry {
  const [cx, , cz] = toWorld(center, y);
  const pos: number[] = [];
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    // Wound so the face points up (so it's lit from above).
    pos.push(cx, y, cz);
    pos.push(cx + Math.cos(a1) * radius, y, cz + Math.sin(a1) * radius);
    pos.push(cx + Math.cos(a0) * radius, y, cz + Math.sin(a0) * radius);
  }
  return flat(pos, color);
}

/** Flat ground triangles: normals straight up, one colour. */
function flat(positions: number[], color: string): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const normals = new Float32Array(positions.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return paint(g, color);
}

/** A slatted park bench with iron ends; built facing −z, the way the sitter looks. */
function bench(b: ParkFixture): THREE.BufferGeometry {
  const parts = [
    box([1.7, 0.06, 0.42], [0, 0.45, 0], WOOD),
    box([1.7, 0.34, 0.05], [0, 0.72, 0.22], WOOD, -0.2),
    box([0.06, 0.45, 0.42], [-0.8, 0.225, 0], IRON),
    box([0.06, 0.45, 0.42], [0.8, 0.225, 0], IRON),
  ];
  return place(merge(parts), b);
}

/** A slim iron post (the lantern on top is drawn separately, so it can glow). */
function lampPost(l: ParkFixture): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.06, 0.08, LAMP_HEIGHT, 6).toNonIndexed();
  pole.translate(0, LAMP_HEIGHT / 2, 0);
  const parts = [
    paint(pole, IRON),
    box([0.26, 0.3, 0.26], [0, 0.15, 0], IRON),
    box([0.4, 0.08, 0.4], [0, LAMP_HEIGHT + 0.46, 0], IRON),
  ];
  return place(merge(parts), l);
}

function box(
  size: [number, number, number],
  at: [number, number, number],
  color: string,
  tilt = 0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(...size).toNonIndexed();
  g.rotateX(tilt);
  g.translate(...at);
  return paint(g, color);
}

/** Moves a part built at the origin (facing −z) to its spot on the lot. */
function place(g: THREE.BufferGeometry, f: ParkFixture): THREE.BufferGeometry {
  g.rotateY(yawFromHeading(f.heading));
  const [x, , z] = toWorld(f.pos);
  g.translate(x, LOT_TOP, z);
  return g;
}

function paint(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(colors, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/** Merges parts into one shape (positions, normals, colours only). */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (parts.length === 0) {
    // An empty shape: one invisible triangle, so every park has an entry.
    return flat([0, -10, 0, 0, -10, 0, 0, -10, 0], '#000000');
  }
  for (const p of parts) p.deleteAttribute('uv');
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}
