import * as THREE from 'three';
import { WATER_LEVEL } from '../../sim/city/scenery/terrain';

/**
 * Two cheap light effects, each one draw call for every light in the city:
 *
 * - LampGlows: a soft halo at every street lamp, always facing the camera. Far away a
 *   lamp is smaller than a pixel and would vanish; the halo never shrinks below a
 *   couple of pixels, so the highway and the bridges show as strings of lights.
 * - WaterReflections: the glow of each lamp near water, stretched into a long streak
 *   on the surface that points at the viewer, broken up by ripples. Real water does
 *   this; a true mirror image would cost far more.
 *
 * Both are adapted from the night street lab (src/lab/street/glows.ts).
 */

export interface LightSource {
  /** World position of the glowing thing. */
  pos: THREE.Vector3;
  color: THREE.Color;
}

/** Additive light fades to nothing in fog (rather than toward the fog colour). */
const FOG_FADE = /* glsl */ `
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      gl_FragColor.rgb *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif
  #endif
`;

/** One square, drawn once per light, with each light's position and colour attached. */
function quadPerLight(sources: readonly LightSource[], y0: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-1, y0, 0, 1, y0, 0, 1, 1, 0, -1, 1, 0], 3),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const pos = new Float32Array(sources.length * 3);
  const color = new Float32Array(sources.length * 3);
  sources.forEach((s, i) => {
    pos.set([s.pos.x, s.pos.y, s.pos.z], i * 3);
    color.set([s.color.r, s.color.g, s.color.b], i * 3);
  });
  geometry.setAttribute('iPos', new THREE.InstancedBufferAttribute(pos, 3));
  geometry.setAttribute('iColor', new THREE.InstancedBufferAttribute(color, 3));
  geometry.instanceCount = sources.length;
  return geometry;
}

const additive = {
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  transparent: true,
  fog: true,
} as const;

export class LampGlows {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { uStrength: { value: 0 }, ...THREE.UniformsLib.fog };

  constructor(sources: readonly LightSource[]) {
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      ...additive,
      vertexShader: /* glsl */ `
        attribute vec3 iPos;
        attribute vec3 iColor;
        varying vec2 vQuad;
        varying vec3 vColor;
        #include <fog_pars_vertex>
        void main() {
          vQuad = position.xy;
          vColor = iColor;
          vec4 mvPosition = viewMatrix * vec4(iPos, 1.0);
          // 1.1 m across up close, and never smaller than about two pixels.
          float size = max(1.1, -mvPosition.z * 0.0024);
          mvPosition.xy += position.xy * size;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float uStrength;
        varying vec2 vQuad;
        varying vec3 vColor;
        #include <fog_pars_fragment>
        void main() {
          float d = length(vQuad);
          float glow = exp(-d * d * 5.0) * (1.0 - smoothstep(0.7, 1.0, d));
          gl_FragColor = vec4(vColor * glow * uStrength, 1.0);
          ${FOG_FADE}
        }`,
    });
    this.mesh = new THREE.Mesh(quadPerLight(sources, -1), material);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'lamp-glows';
    this.mesh.renderOrder = 2;
  }

  setNight(night: number): void {
    this.uniforms.uStrength.value = night * 1.3;
    this.mesh.visible = night > 0.05;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

export class WaterReflections {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = {
    uCamera: { value: new THREE.Vector3() },
    uStrength: { value: 0 },
    uTime: { value: 0 },
    ...THREE.UniformsLib.fog,
  };

  constructor(sources: readonly LightSource[]) {
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      ...additive,
      vertexShader: /* glsl */ `
        uniform vec3 uCamera;
        attribute vec3 iPos;
        attribute vec3 iColor;
        varying vec2 vQuad;
        varying vec3 vColor;
        varying vec2 vSurface;
        varying float vFade;
        #include <fog_pars_vertex>
        const float WATER = ${WATER_LEVEL.toFixed(2)};
        void main() {
          vec2 foot = iPos.xz;
          vec2 toCam = uCamera.xz - foot;
          float d = max(length(toCam), 0.01);
          vec2 dir = toCam / d;
          vec2 side = vec2(-dir.y, dir.x);
          // A light h above the water, seen from e above it: its mirror image lies
          // h / (h + e) of the way from under the light to the viewer.
          float h = max(iPos.y - WATER, 0.5);
          float e = max(uCamera.y - WATER, 0.5);
          float hit = d * h / (h + e);
          float len = 8.0 + h * 3.0 + d * 0.03;
          float start = max(0.0, hit - len);
          float end = min(d - 2.0, hit + len * 0.5);
          float along = mix(start, end, position.y);
          float width = 0.45 + d * 0.004;
          vec2 p = foot + dir * along + side * position.x * width;
          vSurface = p;
          vQuad = vec2(position.x, (along - hit) / len);
          vColor = iColor;
          vFade = (1.0 - smoothstep(700.0, 1300.0, d)) * step(start + 0.5, end);
          vec4 mvPosition = viewMatrix * vec4(p.x, WATER + 0.03, p.y, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float uStrength;
        uniform float uTime;
        varying vec2 vQuad;
        varying vec3 vColor;
        varying vec2 vSurface;
        varying float vFade;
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
          float across = exp(-vQuad.x * vQuad.x * 3.0);
          float along = exp(-vQuad.y * vQuad.y * 3.5);
          // Slow ripples break the streak into soft dashes, drifting gently.
          float ripple = 0.45 + 0.55 * noise(vSurface * 0.9 + vec2(uTime * 0.3, uTime * 0.2));
          gl_FragColor = vec4(vColor * across * along * ripple * vFade * uStrength, 1.0);
          ${FOG_FADE}
        }`,
    });
    // x: across the streak (−1 to 1); y: along it (0 = far end, 1 = near the viewer).
    this.mesh = new THREE.Mesh(quadPerLight(sources, 0), material);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'water-reflections';
    this.mesh.renderOrder = 1;
  }

  setNight(night: number): void {
    this.uniforms.uStrength.value = night * 0.55;
    this.mesh.visible = night > 0.05;
  }

  update(time: number, camera: THREE.Vector3): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uCamera.value.copy(camera);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
