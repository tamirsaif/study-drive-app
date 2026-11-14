import * as THREE from 'three';
import { toWorld } from '../../render/coords';
import type { SkylineBlock } from './layout';
import { NOISE_GLSL } from './materials';

/**
 * The night sky and the far skyline.
 *
 * The sky is a dome that follows the camera: almost black overhead, glowing a hazy
 * magenta at the horizon where the city's light lights up the clouds. The skyline is
 * hundreds of plain boxes with lit windows drawn in one call, with no lighting maths
 * at all; at that distance nobody can tell.
 */

export const FOG_COLOR = new THREE.Color('#1a1328');
export const SKY_RADIUS = 1100;

export function buildSkyDome(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uHorizon: { value: FOG_COLOR }, uTop: { value: new THREE.Color('#020309') } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uHorizon;
      uniform vec3 uTop;
      varying vec3 vDir;
      ${NOISE_GLSL}
      void main() {
        float h = max(vDir.y, 0.0);
        vec3 color = mix(uHorizon * 1.15, uTop, pow(h, 0.45));
        // Low clouds lit from below by the city.
        vec2 p = vDir.xz / max(vDir.y + 0.15, 0.05);
        float clouds = labFbm(p * 1.4) * (1.0 - smoothstep(0.05, 0.6, h));
        color += vec3(0.10, 0.05, 0.12) * clouds;
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 32, 16), material);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  mesh.name = 'sky';
  return mesh;
}

export function buildSkyline(blocks: readonly SkylineBlock[]): THREE.InstancedMesh {
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const material = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsLib.fog },
    fog: true,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vSeed;
      void main() {
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vNormal = normalize(mat3(instanceMatrix) * normal);
        vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 fogColor;
      uniform float fogDensity;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vSeed;
      ${NOISE_GLSL}
      void main() {
        vec3 color = vec3(0.012, 0.012, 0.02);
        if (abs(vNormal.y) < 0.5) {
          vec2 wall = vec2(dot(vWorld.xz, vec2(-vNormal.z, vNormal.x)), vWorld.y);
          vec2 cell = wall / vec2(3.5, 3.6);
          vec2 id = floor(cell);
          vec2 f = abs(fract(cell) - 0.5);
          float window_ = step(f.x, 0.3) * step(f.y, 0.28);
          float lit = step(0.8, labHash(id + vSeed * 71.0));
          vec3 room = labHash(id * 3.1) < 0.6 ? vec3(1.0, 0.7, 0.45) : vec3(0.65, 0.8, 1.0);
          color += room * window_ * lit * 1.4;
        }
        // Thinner fog than the street's, so the skyline shows through the haze.
        float dist = length(vWorld - cameraPosition);
        float fog = exp(-pow(fogDensity * 0.5 * dist, 2.0));
        gl_FragColor = vec4(mix(fogColor, color, fog), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.InstancedMesh(box, material, blocks.length);
  const m = new THREE.Matrix4();
  blocks.forEach((b, i) => {
    const [x, , z] = toWorld(b.center);
    m.makeScale(b.width, b.height, b.depth).setPosition(x, 0, z);
    mesh.setMatrixAt(i, m);
  });
  mesh.computeBoundingSphere();
  mesh.name = 'skyline';
  return mesh;
}
