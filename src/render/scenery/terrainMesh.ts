import * as THREE from 'three';
import {
  sandReach,
  SEABED,
  waterlineY,
  WATER_LEVEL,
  type Terrain,
} from '../../sim/city/scenery/terrain';
import type { Rect } from '../../sim/geometry';
import { toWorld } from '../coords';
import type { SolidBuilder } from './solidBuilder';

/**
 * The ground of a waterfront city: land, sand, sea walls, the promenade and the pier,
 * all added to the shared scenery mesh; and the water, which has its own material.
 */

export const COLORS = {
  grass: '#7d9670',
  sand: '#ecc88e',
  /** Wet sand by the water: darker, as it really is. */
  wetSand: '#8a7254',
  concrete: '#a9a7a0',
  paving: '#b6b0a4',
  wood: '#8c6f52',
  dark: '#474b54',
  rail: '#5d626c',
} as const;

/** Sidewalk height: the promenade and pier are level with the city's sidewalks. */
const WALK_TOP = 0.15;
const RAIL_HEIGHT = 1.05;

/** A stretch of the river bank to leave open: where a bridge lands. [middle x, half width]. */
export type Gap = [number, number];

export function addTerrain(
  solid: SolidBuilder,
  glow: SolidBuilder,
  terrain: Terrain,
  city: Rect,
  bridgeGaps: readonly Gap[],
): void {
  for (const polygon of terrain.land) solid.polygon(polygon, 0, COLORS.grass);
  for (const wall of terrain.seawalls) solid.wall(wall, 0, SEABED, 0, COLORS.concrete);
  // The sand slopes into the sea, darkening as it gets wet toward the waterline.
  solid.slope(terrain.beach.top, 0, terrain.beach.bottom, SEABED, COLORS.sand, COLORS.wetSand);
  // A faint line of surf where the waves run up the sand. It glows a little at
  // night, the way foam catches the city light.
  const surf = terrain.beach.top.map((p) => ({ x: p.x, y: waterlineY(terrain, p.x) - 0.6 }));
  glow.ribbon(surf, -0.5, 0.7, WATER_LEVEL + 0.04, '#33404e');

  // Promenade: a paved slab the height of a sidewalk, with a darker kerb line.
  const p = terrain.promenade;
  slab(solid, p, 0, WALK_TOP, COLORS.paving);
  slab(solid, { ...p, maxY: p.minY + 0.3 }, 0, WALK_TOP + 0.01, COLORS.concrete);

  // A railing along the river bank and the two headland sea walls, the width of the
  // city: a clean edge instead of a bare drop.
  const reach = { from: city.minX - 100, to: city.maxX + 100 };
  let from = reach.from;
  for (const [x, half] of [...bridgeGaps].sort((a, b) => a[0] - b[0])) {
    railing(solid, from, x - half, terrain.riverNorthY + 0.4);
    from = x + half;
  }
  railing(solid, from, reach.to, terrain.riverNorthY + 0.4);
  railing(solid, reach.from, terrain.beachMinX, terrain.coastY - 0.4);
  railing(solid, terrain.beachMaxX, reach.to, terrain.coastY - 0.4);

  addPier(solid, terrain);
  addLifeguardTowers(solid, terrain);
}

/**
 * Small lifeguard huts on stilts along the sand, painted in beach colours. They give
 * the beach a sense of scale from the road, where it would otherwise be a bare strip.
 */
function addLifeguardTowers(solid: SolidBuilder, terrain: Terrain): void {
  const colors = ['#d9604a', '#e9b44c', '#5aa4c4'];
  const span = terrain.beachMaxX - terrain.beachMinX;
  [0.16, 0.36, 0.64, 0.84].forEach((share, k) => {
    const x = terrain.beachMinX + span * share;
    // Halfway down the dry sand, where the slope is still above the water.
    const y = terrain.beachTopY + (waterlineY(terrain, x) - terrain.beachTopY) * 0.45;
    const ground = (SEABED * (y - terrain.beachTopY)) / sandReach(terrain, x);
    for (const [dx, dy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      solid.box(
        { x: x + dx * 1.1, y: y + dy * 1.1 },
        ground - 0.5,
        ground + 2.4,
        0.18,
        0.18,
        0,
        '#e6e2d8',
      );
    }
    solid.box({ x, y }, ground + 2.4, ground + 2.55, 3.2, 3.2, 0, COLORS.wood);
    solid.box(
      { x, y },
      ground + 2.55,
      ground + 4.4,
      2.4,
      2.4,
      0,
      colors[k % colors.length] as string,
    );
    solid.box({ x, y }, ground + 4.4, ground + 4.6, 3, 3, 0, '#e6e2d8');
    // A ramp down to the sand on the side facing the sea.
    solid.beam({ x, y: y + 1.6 }, ground + 2.45, { x, y: y + 5 }, ground, 0.8, COLORS.wood);
  });
}

/** A wooden pier on posts, with a railing each side and a small round shelter at the end. */
function addPier(solid: SolidBuilder, terrain: Terrain): void {
  const { from, to, width } = terrain.pier;
  const line = [from, to];
  solid.ribbon(line, -width / 2, width / 2, WALK_TOP + 0.3, COLORS.wood);
  solid.wall(line, -width / 2, WALK_TOP - 0.2, WALK_TOP + 0.3, COLORS.dark);
  solid.wall(line, width / 2, WALK_TOP - 0.2, WALK_TOP + 0.3, COLORS.dark);
  for (const side of [-1, 1]) {
    const x = side * (width / 2 - 0.1);
    solid.rail(line, x, 0.1, WALK_TOP + 1.2, WALK_TOP + 1.3, COLORS.rail);
    for (let y = from.y + 2; y < to.y; y += 3) {
      solid.box({ x: from.x - x, y }, WALK_TOP + 0.3, WALK_TOP + 1.2, 0.1, 0.1, 0, COLORS.rail);
    }
  }
  for (let y = from.y + 6; y < to.y; y += 12) {
    for (const side of [-1, 1]) {
      solid.box(
        { x: from.x + side * (width / 2 - 0.8), y },
        SEABED,
        WALK_TOP,
        0.5,
        0.5,
        0,
        COLORS.dark,
      );
    }
  }
  // The shelter: a wider platform at the end with a roof on four posts.
  const end = { x: to.x, y: to.y + 5 };
  solid.box(end, WALK_TOP - 0.2, WALK_TOP + 0.3, 14, 14, 0, COLORS.wood);
  for (const [dx, dy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    solid.box(
      { x: end.x + dx * 4, y: end.y + dy * 4 },
      WALK_TOP + 0.3,
      4,
      0.35,
      0.35,
      0,
      COLORS.dark,
    );
    solid.box(
      { x: end.x + dx * 6.4, y: end.y + dy * 6.4 },
      SEABED,
      WALK_TOP,
      0.6,
      0.6,
      0,
      COLORS.dark,
    );
  }
  solid.box(end, 4, 4.5, 10.5, 10.5, 0, COLORS.dark);
}

/** A rail on posts along an east–west line at map height y. */
function railing(solid: SolidBuilder, fromX: number, toX: number, y: number): void {
  const line = [
    { x: fromX, y },
    { x: toX, y },
  ];
  solid.rail(line, 0, 0.1, RAIL_HEIGHT - 0.08, RAIL_HEIGHT, COLORS.rail);
  solid.rail(line, 0, 0.06, 0.5, 0.56, COLORS.rail);
  for (let x = fromX; x <= toX; x += 4) {
    solid.box({ x, y }, 0, RAIL_HEIGHT, 0.12, 0.12, 0, COLORS.rail);
  }
}

function slab(solid: SolidBuilder, r: Rect, bottom: number, top: number, color: string): void {
  solid.box(
    { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 },
    bottom,
    top,
    r.maxX - r.minX,
    r.maxY - r.minY,
    0,
    color,
  );
}

export interface Water {
  mesh: THREE.Mesh;
  /** The colours the water picks up: the sky at the horizon and the moon. */
  setSky(
    horizon: THREE.ColorRepresentation,
    moon: THREE.ColorRepresentation,
    moonDir: THREE.Vector3,
  ): void;
  update(time: number): void;
  dispose(): void;
}

/**
 * The water: one big flat sheet with a small shader. Looking straight down it is dark;
 * at a shallow angle it reflects the sky near the horizon, as real water does. Slow
 * ripples break up the moon's reflection into a glittering path.
 */
export function buildWater(): Water {
  const uniforms = {
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color('#06101c') },
    uSky: { value: new THREE.Color('#2a2350') },
    uMoon: { value: new THREE.Color('#8fa6ff') },
    uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    ...THREE.UniformsLib.fog,
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uSky;
      uniform vec3 uMoon;
      uniform vec3 uMoonDir;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      float hash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      void main() {
        vec3 toEye = cameraPosition - vWorld;
        float dist = length(toEye);
        vec3 V = toEye / dist;
        // Two layers of slow ripples; they flatten out far away so nothing shimmers.
        vec2 p = vWorld.xz;
        float calm = 1.0 / (1.0 + dist * 0.012);
        float nx = noise(p * 0.45 + vec2(uTime * 0.22, 0.0)) + 0.5 * noise(p * 1.3 - vec2(0.0, uTime * 0.35)) - 0.75;
        float nz = noise(p * 0.45 + vec2(31.7, uTime * 0.18)) + 0.5 * noise(p * 1.3 + vec2(uTime * 0.3, 9.2)) - 0.75;
        vec3 N = normalize(vec3(nx * 0.35 * calm, 1.0, nz * 0.35 * calm));
        float facing = max(dot(N, V), 0.0);
        float mirror = pow(1.0 - facing, 4.0);
        vec3 color = mix(uDeep, uSky, clamp(mirror, 0.0, 1.0) * 0.85);
        vec3 H = normalize(V + uMoonDir);
        color += uMoon * pow(max(dot(N, H), 0.0), 220.0) * 1.2;
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), material);
  mesh.position.set(...toWorld({ x: 0, y: 0 }, WATER_LEVEL));
  mesh.name = 'water';
  return {
    mesh,
    setSky(horizon, moon, moonDir) {
      uniforms.uSky.value.set(horizon);
      uniforms.uMoon.value.set(moon);
      uniforms.uMoonDir.value.copy(moonDir);
    },
    update(time) {
      uniforms.uTime.value = time;
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
