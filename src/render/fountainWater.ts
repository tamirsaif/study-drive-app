import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Running water for the plaza fountains: a jet rising from the column, an umbrella of
 * water falling back onto the bowl, a thin curtain spilling from the bowl's rim into
 * the basin, and slow rings spreading where it lands.
 *
 * It's all a few thin see-through surfaces. The movement is a shader scrolling soft
 * streaks along each surface in the direction the water flows, so it costs one draw
 * call for every fountain in the city and no particles. Calm and steady: the water
 * keeps flowing, nothing bursts or flickers.
 */

/** Heights (m above the plaza) and radii as shares of the basin, matching landmarks.ts. */
const COLUMN_TOP = 3.5;
const JET_HEIGHT = 2.1;
const BOWL_TOP = 1.9;
const BOWL_RADIUS = 0.25;
const BASIN_WATER = 0.5;

export interface FountainWater {
  mesh: THREE.Mesh;
  update(time: number): void;
  /** 0 (day) to 1 (night): water is lit less at night. */
  setNight(night: number): void;
  dispose(): void;
}

/**
 * Builds the water for fountains whose basin radius is `radius` (m). `place` moves
 * each one from the origin into position.
 */
export function buildFountainWater(
  fountains: Array<{ radius: number; place: THREE.Matrix4 }>,
): FountainWater {
  const pieces = fountains.flatMap(({ radius, place }) =>
    waterPieces(radius).map((g) => g.applyMatrix4(place)),
  );
  const geometry = pieces.length > 0 ? mergeGeometries(pieces) : new THREE.BufferGeometry();
  for (const g of pieces) g.dispose();

  const uniforms = {
    uTime: { value: 0 },
    uLight: { value: 1 },
    ...THREE.UniformsLib.fog,
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute float flow;
      varying vec2 vUv;
      varying float vFlow;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vFlow = flow;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uLight;
      varying vec2 vUv;
      varying float vFlow;
      #include <fog_pars_fragment>
      // Smooth value noise: soft streaks with no hard edges.
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        // vUv.x runs round the fountain, vUv.y along the flow; vFlow is its speed.
        float along = vUv.y * 6.0 - uTime * vFlow;
        float streaks = noise(vec2(vUv.x * 64.0, along)) * 0.6 + noise(vec2(vUv.x * 110.0, along * 2.3)) * 0.4;
        float alpha;
        if (vFlow < 0.0) {
          // Ripples: rings drifting outward from the middle, fading at the edge.
          float ring = 0.5 + 0.5 * sin((vUv.y * 9.0 + uTime * 0.6) * 6.2832);
          alpha = ring * ring * 0.13 * (1.0 - vUv.y);
        } else {
          // Thinner and more broken toward the end of each fall.
          // Separate threads of water with clear gaps between them, more broken
          // toward the end of each fall.
          alpha = (0.04 + 0.5 * smoothstep(0.42, 0.85, streaks)) * (1.0 - 0.5 * vUv.y);
        }
        vec3 color = mix(vec3(0.72, 0.84, 0.92), vec3(1.0), streaks * 0.5) * uLight;
        gl_FragColor = vec4(color, alpha);
        #include <fog_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'fountain-water';
  // Drawn after the basin's opaque water so the ripples lie on top of it.
  mesh.renderOrder = 1;
  return {
    mesh,
    update(time) {
      uniforms.uTime.value = time;
    },
    setNight(night) {
      uniforms.uLight.value = 1 - 0.6 * night;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/** The four water surfaces of one fountain, at the origin. */
function waterPieces(r: number): THREE.BufferGeometry[] {
  const top = COLUMN_TOP + JET_HEIGHT;
  const bowl = r * BOWL_RADIUS;
  // The jet: a slim column of water rising from the top of the stone column.
  const jet = lathe(
    [
      [0.09, COLUMN_TOP],
      [0.06, top - 0.3],
      [0.02, top],
    ],
    4,
  );
  // The umbrella: water arching out from the top and falling onto the bowl, a
  // parabola like a real jet's spray.
  const umbrella: Array<[number, number]> = [];
  for (let k = 0; k <= 10; k++) {
    const t = k / 10;
    umbrella.push([0.02 + (bowl * 0.92 - 0.02) * t, top - (top - BOWL_TOP - 0.05) * t * t]);
  }
  // The curtain: a thin sheet spilling over the bowl's lip down to the basin.
  const curtain = lathe(
    [
      [bowl + 0.02, BOWL_TOP],
      [bowl + 0.12, BOWL_TOP - 0.3],
      [bowl + 0.2, BASIN_WATER],
    ],
    3.5,
  );
  // Ripples: a flat disc on the basin water, rings spreading out from the curtain.
  const ripples = new THREE.RingGeometry(bowl + 0.2, r * 0.9, 48, 1).rotateX(-Math.PI / 2);
  ripples.translate(0, BASIN_WATER + 0.01, 0);
  ripples.setAttribute('uv', ringUv(ripples, bowl + 0.2, r * 0.9));
  ripples.setAttribute('flow', constant(ripples, -1));
  return [jet, lathe(umbrella, 3), curtain, ripples];
}

/**
 * A surface of revolution from (radius, height) points, with uv.x going round and
 * uv.y along the profile (the way the water flows), and a `flow` speed attribute.
 */
function lathe(profile: Array<[number, number]>, flow: number): THREE.BufferGeometry {
  const points = profile.map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(points, 32);
  // LatheGeometry's uv: x round the turn, y along the points. That's what we need.
  g.setAttribute('flow', constant(g, flow));
  g.deleteAttribute('normal');
  return g;
}

function constant(g: THREE.BufferGeometry, value: number): THREE.BufferAttribute {
  const count = g.getAttribute('position').count;
  return new THREE.Float32BufferAttribute(new Array<number>(count).fill(value), 1);
}

/** uv for the ripple disc: x round the middle, y from the inner edge (0) to the outer (1). */
function ringUv(g: THREE.BufferGeometry, inner: number, outer: number): THREE.BufferAttribute {
  const pos = g.getAttribute('position');
  const uv: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    uv.push(Math.atan2(z, x) / (2 * Math.PI) + 0.5, (Math.hypot(x, z) - inner) / (outer - inner));
  }
  g.deleteAttribute('normal');
  return new THREE.Float32BufferAttribute(uv, 2);
}
