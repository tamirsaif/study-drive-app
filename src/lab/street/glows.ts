import * as THREE from 'three';
import { NOISE_GLSL, nightUniforms } from './materials';

/**
 * Cheap light effects, each drawn as one batch of quads (one draw call):
 * - GlowSprites: soft halos round lamps and headlights, as if the damp air scattered
 *   the light. They always face the camera.
 * - ReflectionStreaks: the fake wet-road reflection. Lights reflected in wet tarmac
 *   don't appear as sharp mirror images but as long streaks stretched toward the
 *   viewer. So each light gets a streak lying on the road, from roughly where its
 *   mirror image would be, pointing at the camera, broken up by the same puddle
 *   pattern the road uses.
 */

export interface LightSource {
  pos: THREE.Vector3;
  color: THREE.Color;
  /** Rough size of the glowing thing (m). */
  size: number;
}

/** One unit quad, instanced once per light; per-light data in instance attributes. */
function instancedQuad(
  sources: readonly LightSource[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0], 3),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const pos = new THREE.InstancedBufferAttribute(new Float32Array(sources.length * 3), 3);
  const color = new THREE.InstancedBufferAttribute(new Float32Array(sources.length * 3), 3);
  const size = new THREE.InstancedBufferAttribute(new Float32Array(sources.length), 1);
  sources.forEach((s, i) => {
    pos.setXYZ(i, s.pos.x, s.pos.y, s.pos.z);
    color.setXYZ(i, s.color.r, s.color.g, s.color.b);
    size.setX(i, s.size);
  });
  geometry.setAttribute('iPos', pos);
  geometry.setAttribute('iColor', color);
  geometry.setAttribute('iSize', size);
  geometry.instanceCount = sources.length;
  return { geometry, pos, color };
}

const FOG_FADE = /* glsl */ `
  // Additive light: fog fades it toward nothing.
  #ifdef FOG_EXP2
    gl_FragColor.rgb *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #endif
`;

export class GlowSprites {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.InstancedBufferAttribute;
  private readonly color: THREE.InstancedBufferAttribute;

  constructor(sources: readonly LightSource[], strength: number) {
    const quad = instancedQuad(sources, -1, -1, 1, 1);
    this.pos = quad.pos;
    this.color = quad.color;
    const material = new THREE.ShaderMaterial({
      uniforms: { uStrength: { value: strength }, ...THREE.UniformsLib.fog },
      vertexShader: /* glsl */ `
        attribute vec3 iPos;
        attribute vec3 iColor;
        attribute float iSize;
        varying vec2 vQuad;
        varying vec3 vColor;
        #include <fog_pars_vertex>
        void main() {
          vQuad = position.xy;
          vColor = iColor;
          vec4 mvPosition = viewMatrix * vec4(iPos, 1.0);
          mvPosition.xy += position.xy * iSize;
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
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      fog: true,
    });
    this.mesh = new THREE.Mesh(quad.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'glows';
  }

  /** Moves light i (for car headlights) and sets its colour and brightness. */
  set(i: number, pos: THREE.Vector3, color?: THREE.Color): void {
    this.pos.setXYZ(i, pos.x, pos.y, pos.z);
    this.pos.needsUpdate = true;
    if (color) {
      this.color.setXYZ(i, color.r, color.g, color.b);
      this.color.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

export class ReflectionStreaks {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = {
    uCamera: { value: new THREE.Vector3() },
    uStrength: { value: 1 },
    uWet: nightUniforms.uWet,
  };

  constructor(sources: readonly LightSource[]) {
    // x: across the streak (−1 to 1); y: along it (0 = far end, 1 = near the camera).
    const quad = instancedQuad(sources, -1, 0, 1, 1);
    const material = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, ...THREE.UniformsLib.fog },
      vertexShader: /* glsl */ `
        uniform vec3 uCamera;
        attribute vec3 iPos;
        attribute vec3 iColor;
        attribute float iSize;
        varying vec2 vQuad;
        varying vec3 vColor;
        varying vec2 vGround;
        varying float vFade;
        #include <fog_pars_vertex>
        void main() {
          vec2 foot = iPos.xz;
          vec2 toCam = uCamera.xz - foot;
          float d = max(length(toCam), 0.01);
          vec2 dir = toCam / d;
          vec2 side = vec2(-dir.y, dir.x);
          // Mirror image of a light h up, seen from eye height e: the reflection sits
          // h / (h + e) of the way from under the light to the camera.
          float h = max(iPos.y, 0.5);
          float hit = d * h / (h + uCamera.y);
          float len = 3.0 + h * 2.2;
          float start = max(0.0, hit - len);
          float end = min(d - 1.5, hit + len * 0.35);
          float along = mix(start, end, position.y);
          float width = 0.25 + min(iSize, 6.0) * 0.1;
          vec2 p = foot + dir * along + side * position.x * width;
          vGround = p;
          vQuad = vec2(position.x, (along - hit) / len);
          vColor = iColor;
          // Streaks only show nearby and only while the light is ahead of us.
          vFade = (1.0 - smoothstep(60.0, 110.0, d)) * step(start + 0.5, end);
          vec4 mvPosition = viewMatrix * vec4(p.x, 0.025, p.y, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float uStrength;
        uniform float uWet;
        varying vec2 vQuad;
        varying vec3 vColor;
        varying vec2 vGround;
        varying float vFade;
        #include <fog_pars_fragment>
        ${NOISE_GLSL}
        void main() {
          float across = exp(-vQuad.x * vQuad.x * 3.5);
          float along = exp(-vQuad.y * vQuad.y * 5.0);
          // Brighter in puddles, broken up on rough tarmac, so it reads as water.
          float water = mix(0.25, 1.0, labPuddle(vGround)) * (0.6 + 0.4 * labNoise(vGround * 1.7));
          float k = across * along * water * vFade * uWet * uStrength;
          gl_FragColor = vec4(vColor * k, 1.0);
          ${FOG_FADE}
        }`,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      fog: true,
    });
    this.mesh = new THREE.Mesh(quad.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'reflection-streaks';
    // Draw after the road, before the neon.
    this.mesh.renderOrder = 1;
  }

  update(camera: THREE.Vector3, strength: number): void {
    this.uniforms.uCamera.value.copy(camera);
    this.uniforms.uStrength.value = strength;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
