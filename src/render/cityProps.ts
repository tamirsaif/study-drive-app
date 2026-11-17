import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { City } from '../sim/city/generateCity';
import { carStyleFromRoll } from '../sim/vehicles/catalog';
import { createCarMaterial } from './cars/carMaterial';
import { createCarBatch, paintColor, wantsFarShape } from './cars/fleet';
import { chunked } from './chunks';
import { toWorld } from './coords';

/**
 * Trees, streetlights (with soft light pools on the road at night) and parked cars.
 * Each kind of object is instanced per map chunk: thousands of them cost only a few
 * draw calls, and chunks out of view are skipped entirely. The parked cars are one
 * batch for the whole city (see cars/fleet.ts): one draw call, with cars out of view
 * skipped one by one.
 */

const SIDEWALK_TOP = 0.15;
const LIGHT_HEIGHT = 6.2;
/** How far the lamp arm reaches out over the road (m). */
const LIGHT_REACH = 1.8;

export interface CityProps {
  group: THREE.Group;
  setNight(night: number): void;
  /** 0 (dry) to 1 (soaked): wet ground mirrors the lamps, so their pools look brighter. */
  setWet(wet: number): void;
  /** Once a frame: parked cars far from the camera switch to their simple shape. */
  update(camera: THREE.Vector3): void;
  dispose(): void;
}

export function buildCityProps(city: City): CityProps {
  const group = new THREE.Group();
  group.name = 'props';
  const { parkedCars } = city.props;
  // A waterfront city adds its own leafy trees and lamps (riverside, bridges, highway).
  const trees = [...city.props.trees, ...(city.scenery?.parkTrees ?? [])];
  const lights = [...city.props.lights, ...(city.scenery?.lamps ?? [])];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  const place = (
    x: number,
    y: number,
    z: number,
    yaw: number,
    sx: number,
    sy: number,
    sz: number,
  ) =>
    m.compose(
      new THREE.Vector3(x, y, z),
      q.setFromAxisAngle(up, yaw),
      new THREE.Vector3(sx, sy, sz),
    );

  const lampMaterial = new THREE.MeshLambertMaterial({ color: '#dcdcd2', emissive: '#ffd59a' });
  // Light pools: soft additive discs on the ground under each lamp, night only.
  const poolMaterial = new THREE.MeshBasicMaterial({
    color: '#ffb866',
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    map: radialTexture(),
  });
  const pools: THREE.InstancedMesh[] = [];

  // Shared geometries and materials; each chunk only adds its own instance list.
  // Parts that share a material are merged into one shape (trunk and crown, pole and
  // arm), so each kind of object is one draw call per chunk, not two.
  const treeGeo = treeGeometry();
  const postGeo = lampPostGeometry();
  const lampGeo = new THREE.BoxGeometry(0.7, 0.18, 0.35);
  const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const metalMat = new THREE.MeshLambertMaterial({ color: '#4a4f58' });

  // Trees: a trunk and a faceted crown, with slightly different greens.
  for (const chunk of chunked(trees, (t) => t.pos)) {
    const mesh = instanced(treeGeo, treeMat, chunk.length);
    chunk.forEach((t, i) => {
      const [x, , z] = toWorld(t.pos);
      mesh.setMatrixAt(i, place(x, SIDEWALK_TOP, z, i, t.radius, t.height, t.radius));
      const n = Math.round(t.pos.x * 7 + t.pos.y * 13);
      color.setHSL(0.27 + (Math.abs(n) % 10) * 0.006, 0.42, 0.33 + (Math.abs(n * 3) % 10) * 0.012);
      mesh.setColorAt(i, color);
    });
    finish(group, [mesh], true);
  }

  // Streetlights: a pole with an arm over the road, and a lamp that glows at night.
  // Thin poles cast almost no visible shadow, so they skip the shadow pass.
  for (const chunk of chunked(lights, (l) => l.pos)) {
    const posts = instanced(postGeo, metalMat, chunk.length);
    const lamps = instanced(lampGeo, lampMaterial, chunk.length);
    const chunkPools = instanced(poolGeo, poolMaterial, chunk.length);
    chunkPools.renderOrder = 1;
    chunk.forEach((l, i) => {
      const [x, , z] = toWorld(l.pos);
      const [dx, , dz] = toWorld({ x: Math.cos(l.heading), y: Math.sin(l.heading) });
      // The arm points along the heading; in world terms the yaw from +x is atan2(-dz, dx).
      const yaw = Math.atan2(-dz, dx);
      // Lamps on a bridge stand on its deck, not on the ground.
      const ground = (l.base ?? 0) + SIDEWALK_TOP;
      posts.setMatrixAt(i, place(x, ground, z, yaw, 1, 1, 1));
      lamps.setMatrixAt(
        i,
        place(
          x + dx * LIGHT_REACH,
          ground + LIGHT_HEIGHT - 0.12,
          z + dz * LIGHT_REACH,
          yaw,
          1,
          1,
          1,
        ),
      );
      chunkPools.setMatrixAt(
        i,
        place(
          x + dx * (LIGHT_REACH + 1),
          (l.base ?? 0) + 0.06,
          z + dz * (LIGHT_REACH + 1),
          0,
          16,
          1,
          16,
        ),
      );
    });
    finish(group, [posts, lamps], false);
    finish(group, [chunkPools], false);
    pools.push(chunkPools);
  }

  // Parked cars: the same types and paints as the traffic, each fixed by its own roll.
  // Their glass and soft shadows are a second, see-through batch.
  const carBatch = createCarBatch(parkedCars.length, createCarMaterial());
  const glassBatch = createCarBatch(
    parkedCars.length,
    createCarMaterial({ seeThrough: true, doubleSided: true }),
    'overlay',
  );
  const carSpots = parkedCars.map((c) => {
    const style = carStyleFromRoll(c.style);
    const id = carBatch.mesh.addInstance(carBatch.nearIds[style.model] as number);
    const glassId = glassBatch.mesh.addInstance(glassBatch.nearIds[style.model] as number);
    const [x, , z] = toWorld(c.pos);
    // Car models face −z; heading 0 (east) needs a quarter turn, as in coords.ts.
    const matrix = place(x, 0, z, c.heading - Math.PI / 2, 1, 1, 1);
    carBatch.mesh.setMatrixAt(id, matrix);
    glassBatch.mesh.setMatrixAt(glassId, matrix);
    carBatch.mesh.setColorAt(id, paintColor(style.paint));
    return { id, glassId, x, z, model: style.model, far: false };
  });
  // The batch skips cars out of view itself, so the mesh as a whole is never skipped.
  carBatch.mesh.frustumCulled = false;
  carBatch.mesh.castShadow = true;
  carBatch.mesh.receiveShadow = true;
  glassBatch.mesh.frustumCulled = false;
  if (parkedCars.length > 0) group.add(carBatch.mesh, glassBatch.mesh);

  const lightState = { night: 0, wet: 0 };
  const updateLights = (): void => {
    lampMaterial.emissiveIntensity = lightState.night * 1.3;
    poolMaterial.opacity = lightState.night * 0.16 * (1 + 0.7 * lightState.wet);
    for (const p of pools) p.visible = lightState.night > 0.05;
  };

  return {
    group,
    setNight(night) {
      lightState.night = night;
      updateLights();
    },
    setWet(wet) {
      lightState.wet = wet;
      updateLights();
    },
    update(camera) {
      for (const car of carSpots) {
        const dx = car.x - camera.x;
        const dz = car.z - camera.z;
        const far = wantsFarShape(dx * dx + dz * dz + camera.y * camera.y, car.far);
        if (far === car.far) continue;
        car.far = far;
        const ids = far ? carBatch.farIds : carBatch.nearIds;
        carBatch.mesh.setGeometryIdAt(car.id, ids[car.model] as number);
        const glassIds = far ? glassBatch.farIds : glassBatch.nearIds;
        glassBatch.mesh.setGeometryIdAt(car.glassId, glassIds[car.model] as number);
      }
    },
    dispose() {
      // Geometries and materials are shared between chunks: dispose each once.
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          geometries.add(obj.geometry);
          materials.add(obj.material as THREE.Material);
        }
      });
      // The car batch also owns textures holding each car's position and colour.
      carBatch.mesh.dispose();
      glassBatch.mesh.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) {
        (m as THREE.MeshBasicMaterial).map?.dispose();
        m.dispose();
      }
    },
  };
}

/**
 * Gives every corner of a shape one colour, so differently coloured parts can be
 * merged. Each copy's own colour (setColorAt) is then multiplied on top.
 */
function painted(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.deleteAttribute('uv');
  const count = flat.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colors.set([color.r, color.g, color.b], i * 3);
  flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return flat;
}

/**
 * A tree 1 m tall with a crown 1 m in radius, scaled per tree by (radius, height,
 * radius). The crown's green comes from each tree's own colour; the trunk's paint is
 * chosen so that, multiplied by a typical crown green, it comes out bark brown.
 */
function treeGeometry(): THREE.BufferGeometry {
  const typicalCrown = new THREE.Color().setHSL(0.3, 0.42, 0.38);
  const bark = new THREE.Color('#6b5038');
  const trunkPaint = new THREE.Color(
    bark.r / typicalCrown.r,
    bark.g / typicalCrown.g,
    bark.b / typicalCrown.b,
  );
  // Trunk: 40% of the height; crown: 38% tall, its middle a little above the trunk.
  const trunk = new THREE.CylinderGeometry(0.075, 0.11, 0.4, 5, 1, true).translate(0, 0.2, 0);
  const crown = new THREE.IcosahedronGeometry(1, 0).scale(1, 0.38, 1).translate(0, 0.645, 0);
  return mergeGeometries([painted(trunk, trunkPaint), painted(crown, new THREE.Color(1, 1, 1))]);
}

/** A lamp post: a pole and an arm reaching out along +x to where the lamp hangs. */
function lampPostGeometry(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.07, 0.1, LIGHT_HEIGHT, 5, 1, true).translate(
    0,
    LIGHT_HEIGHT / 2,
    0,
  );
  const arm = new THREE.BoxGeometry(LIGHT_REACH, 0.08, 0.08).translate(
    LIGHT_REACH / 2,
    LIGHT_HEIGHT,
    0,
  );
  pole.deleteAttribute('uv');
  arm.deleteAttribute('uv');
  return mergeGeometries([pole.toNonIndexed(), arm.toNonIndexed()]);
}

function instanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  count: number,
): THREE.InstancedMesh {
  return new THREE.InstancedMesh(geometry, material, count);
}

/** Adds a chunk's meshes, with bounds for culling and optional shadows. */
function finish(group: THREE.Group, meshes: THREE.InstancedMesh[], shadows: boolean): void {
  for (const mesh of meshes) {
    mesh.computeBoundingSphere();
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    group.add(mesh);
  }
}

/** A soft round spot fading to transparent at the edge, for the light pools. */
function radialTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(canvas);
}
