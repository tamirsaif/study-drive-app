import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Tree } from '../../sim/city/props';
import type { Bench } from '../../sim/city/scenery/furniture';
import type { Terrain } from '../../sim/city/scenery/terrain';
import { chunked } from '../chunks';
import { toWorld } from '../coords';

/**
 * Pines, palms and benches. Each kind is one small model drawn many times
 * ("instancing"), split into map chunks so the ones behind you aren't drawn at all.
 */

const SIDEWALK_TOP = 0.15;
const PIER_TOP = 0.45;

export function buildPlants(
  forest: readonly Tree[],
  palms: readonly Tree[],
  benches: readonly Bench[],
  terrain: Terrain,
): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  group.name = 'plants';
  const pineGeo = pineGeometry();
  const palmGeo = palmGeometry();
  const benchGeo = benchGeometry();
  const leaves = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const fronds = new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  const wood = new THREE.MeshLambertMaterial({ vertexColors: true });

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  const place = (mesh: THREE.InstancedMesh, i: number, t: Tree, base: number): void => {
    const [x, , z] = toWorld(t.pos);
    // A turn and a shade that depend only on where the tree stands: always the same.
    const n = Math.abs(Math.round(t.pos.x * 7 + t.pos.y * 13));
    m.compose(
      new THREE.Vector3(x, base, z),
      q.setFromAxisAngle(up, n % 6),
      new THREE.Vector3(t.radius, t.height, t.radius),
    );
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, tint.setScalar(0.8 + (n % 9) * 0.045));
  };

  for (const chunk of chunked(forest, (t) => t.pos)) {
    const pines = new THREE.InstancedMesh(pineGeo, leaves, chunk.length);
    chunk.forEach((t, i) => place(pines, i, t, 0));
    pines.computeBoundingSphere();
    group.add(pines);
  }
  if (palms.length > 0) {
    const mesh = new THREE.InstancedMesh(palmGeo, fronds, palms.length);
    palms.forEach((t, i) => place(mesh, i, t, SIDEWALK_TOP));
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  for (const chunk of chunked(benches, (b) => b.pos)) {
    const mesh = new THREE.InstancedMesh(benchGeo, wood, chunk.length);
    chunk.forEach((b, i) => {
      const [x, , z] = toWorld(b.pos);
      const onPier =
        b.pos.y > terrain.pier.from.y &&
        Math.abs(b.pos.x - terrain.pier.from.x) < terrain.pier.width;
      m.compose(
        new THREE.Vector3(x, onPier ? PIER_TOP : SIDEWALK_TOP, z),
        q.setFromAxisAngle(up, b.heading),
        new THREE.Vector3(1, 1, 1),
      );
      mesh.setMatrixAt(i, m);
    });
    mesh.computeBoundingSphere();
    group.add(mesh);
  }

  return {
    group,
    dispose() {
      for (const g of [pineGeo, palmGeo, benchGeo]) g.dispose();
      for (const mat of [leaves, fronds, wood]) mat.dispose();
    },
  };
}

/** Gives every corner of a shape the same colour, so shapes can be merged. */
function painted(geometry: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colors.set([c.r, c.g, c.b], i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // Merging needs every part to have the same set of attributes.
  geometry.deleteAttribute('uv');
  return geometry.index ? geometry.toNonIndexed() : geometry;
}

/** A pine 1 m tall and 1 m in radius (scaled per tree): a trunk and two cones. */
function pineGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.1, 0.14, 0.24, 5, 1, true).translate(0, 0.12, 0);
  const lower = new THREE.ConeGeometry(1, 0.56, 6, 1, true).translate(0, 0.16 + 0.28, 0);
  const upper = new THREE.ConeGeometry(0.66, 0.56, 6, 1, true).translate(0, 0.44 + 0.28, 0);
  return mergeGeometries([
    painted(trunk, '#5a4634'),
    painted(lower, '#2c5a3c'),
    painted(upper, '#35684a'),
  ]);
}

/** A palm 1 m tall with fronds 1 m long (scaled per tree): a thin trunk and 8 fronds. */
function palmGeometry(): THREE.BufferGeometry {
  const parts = [
    painted(new THREE.CylinderGeometry(0.05, 0.08, 1, 5, 1, true).translate(0, 0.5, 0), '#7a6650'),
  ];
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + (k % 2) * 0.2;
    const droop = k % 2 === 0 ? 0.06 : 0.14;
    // Each frond arches up a little, then hangs down at the tip.
    const along = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.13);
    const root = new THREE.Vector3(0, 1, 0);
    const mid = along
      .clone()
      .multiplyScalar(0.55)
      .setY(1.05 - droop * 0.4);
    const tip = along
      .clone()
      .multiplyScalar(1)
      .setY(1 - droop - 0.14);
    const points = [
      root.clone().sub(side), root.clone().add(side), mid.clone().add(side),
      root.clone().sub(side), mid.clone().add(side), mid.clone().sub(side),
      mid.clone().sub(side), mid.clone().add(side), tip,
    ]; // prettier-ignore
    const g = new THREE.BufferGeometry().setFromPoints(points);
    g.computeVertexNormals();
    parts.push(painted(g, k % 2 === 0 ? '#3f7a4a' : '#356b41'));
  }
  return mergeGeometries(parts);
}

/** A park bench facing +x: a seat, a backrest and two metal ends. */
function benchGeometry(): THREE.BufferGeometry {
  const slat = '#8a6a48';
  const metal = '#3c4048';
  return mergeGeometries([
    painted(new THREE.BoxGeometry(0.46, 0.06, 1.6).translate(0, 0.45, 0), slat),
    painted(new THREE.BoxGeometry(0.06, 0.42, 1.6).translate(-0.24, 0.72, 0), slat),
    painted(new THREE.BoxGeometry(0.5, 0.45, 0.07).translate(-0.02, 0.225, 0.7), metal),
    painted(new THREE.BoxGeometry(0.5, 0.45, 0.07).translate(-0.02, 0.225, -0.7), metal),
  ]);
}
