import * as THREE from 'three';
import type { City } from '../sim/city/generateCity';
import { chunked } from './chunks';
import { toWorld } from './coords';

/**
 * Trees, streetlights (with soft light pools on the road at night) and parked cars.
 * Each kind of object is instanced per map chunk: thousands of them cost only a few
 * draw calls, and chunks out of view are skipped entirely.
 */

const SIDEWALK_TOP = 0.15;
const LIGHT_HEIGHT = 6.2;
/** How far the lamp arm reaches out over the road (m). */
const LIGHT_REACH = 1.8;
const CAR_COLORS = ['#b8c4d3', '#2f3a4a', '#9c2f2f', '#e6e1d6', '#3e6d8e', '#58614a', '#c78b3c'];

export interface CityProps {
  group: THREE.Group;
  setNight(night: number): void;
  /** 0 (dry) to 1 (soaked): wet ground mirrors the lamps, so their pools look brighter. */
  setWet(wet: number): void;
  dispose(): void;
}

export function buildCityProps(city: City): CityProps {
  const group = new THREE.Group();
  group.name = 'props';
  const { trees, lights, parkedCars } = city.props;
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
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.26, 1, 5, 1, true);
  const crownGeo = new THREE.IcosahedronGeometry(1, 0);
  const poleGeo = new THREE.CylinderGeometry(0.07, 0.1, 1, 5, 1, true);
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const lampGeo = new THREE.BoxGeometry(0.7, 0.18, 0.35);
  const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const bodyGeo = new THREE.BoxGeometry(1.8, 0.75, 4.3);
  const cabinGeo = new THREE.BoxGeometry(1.6, 0.55, 2.2);
  const trunkMat = new THREE.MeshLambertMaterial({ color: '#6b5038' });
  const crownMat = new THREE.MeshLambertMaterial({ flatShading: true });
  const metalMat = new THREE.MeshLambertMaterial({ color: '#4a4f58' });
  const bodyMat = new THREE.MeshLambertMaterial({ flatShading: true });
  const cabinMat = new THREE.MeshLambertMaterial({ color: '#2b3440' });

  // Trees: a trunk and a faceted crown, with slightly different greens.
  for (const chunk of chunked(trees, (t) => t.pos)) {
    const trunks = instanced(trunkGeo, trunkMat, chunk.length);
    const crowns = instanced(crownGeo, crownMat, chunk.length);
    chunk.forEach((t, i) => {
      const [x, , z] = toWorld(t.pos);
      const trunk = t.height * 0.4;
      trunks.setMatrixAt(i, place(x, SIDEWALK_TOP + trunk / 2, z, 0, 1, trunk, 1));
      crowns.setMatrixAt(
        i,
        place(x, SIDEWALK_TOP + trunk + t.radius * 0.8, z, i, t.radius, t.height * 0.38, t.radius),
      );
      const n = Math.round(t.pos.x * 7 + t.pos.y * 13);
      color.setHSL(0.27 + (Math.abs(n) % 10) * 0.006, 0.42, 0.33 + (Math.abs(n * 3) % 10) * 0.012);
      crowns.setColorAt(i, color);
    });
    finish(group, [trunks, crowns], true);
  }

  // Streetlights: a pole, an arm over the road, and a lamp that glows at night.
  // Thin poles cast almost no visible shadow, so they skip the shadow pass.
  for (const chunk of chunked(lights, (l) => l.pos)) {
    const poles = instanced(poleGeo, metalMat, chunk.length);
    const arms = instanced(boxGeo, metalMat, chunk.length);
    const lamps = instanced(lampGeo, lampMaterial, chunk.length);
    const chunkPools = instanced(poolGeo, poolMaterial, chunk.length);
    chunkPools.renderOrder = 1;
    chunk.forEach((l, i) => {
      const [x, , z] = toWorld(l.pos);
      const [dx, , dz] = toWorld({ x: Math.cos(l.heading), y: Math.sin(l.heading) });
      // The arm points along the heading; in world terms the yaw from +x is atan2(-dz, dx).
      const yaw = Math.atan2(-dz, dx);
      poles.setMatrixAt(i, place(x, SIDEWALK_TOP + LIGHT_HEIGHT / 2, z, 0, 1, LIGHT_HEIGHT, 1));
      arms.setMatrixAt(
        i,
        place(
          x + (dx * LIGHT_REACH) / 2,
          SIDEWALK_TOP + LIGHT_HEIGHT,
          z + (dz * LIGHT_REACH) / 2,
          yaw,
          LIGHT_REACH,
          0.08,
          0.08,
        ),
      );
      lamps.setMatrixAt(
        i,
        place(
          x + dx * LIGHT_REACH,
          SIDEWALK_TOP + LIGHT_HEIGHT - 0.12,
          z + dz * LIGHT_REACH,
          yaw,
          1,
          1,
          1,
        ),
      );
      chunkPools.setMatrixAt(
        i,
        place(x + dx * (LIGHT_REACH + 1), 0.06, z + dz * (LIGHT_REACH + 1), 0, 16, 1, 16),
      );
    });
    finish(group, [poles, arms, lamps], false);
    finish(group, [chunkPools], false);
    pools.push(chunkPools);
  }

  // Parked cars: a body and a cabin, in a handful of everyday colours.
  for (const chunk of chunked(parkedCars, (c) => c.pos)) {
    const bodies = instanced(bodyGeo, bodyMat, chunk.length);
    const cabins = instanced(cabinGeo, cabinMat, chunk.length);
    chunk.forEach((c, i) => {
      const [x, , z] = toWorld(c.pos);
      // Car models face −z; heading 0 (east) needs a quarter turn, as in coords.ts.
      const yaw = c.heading - Math.PI / 2;
      bodies.setMatrixAt(i, place(x, 0.55, z, yaw, 1, 1, 1));
      cabins.setMatrixAt(i, place(x, 1.2, z, yaw, 1, 1, 1));
      bodies.setColorAt(
        i,
        color.set(CAR_COLORS[Math.floor(c.color * CAR_COLORS.length)] ?? '#888'),
      );
    });
    finish(group, [bodies, cabins], true);
  }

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
      for (const g of geometries) g.dispose();
      for (const m of materials) {
        (m as THREE.MeshBasicMaterial).map?.dispose();
        m.dispose();
      }
    },
  };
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
