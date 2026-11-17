import * as THREE from 'three';
import type { TimeOfDay } from '../state/persistence';

/**
 * Lighting presets for each time of day: sky colours, sun angle and colour, ambient
 * light, fog, how much things glow at night, and the bloom (soft glow) settings.
 * Plain data, so adding a new mood is just adding an entry.
 */
export interface LightingPreset {
  skyTop: string;
  skyHorizon: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  sunColor: string;
  sunIntensity: number;
  /** Degrees above the horizon. */
  sunElevation: number;
  /** Degrees clockwise from north. */
  sunAzimuth: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  /** 0 (day) to 1 (full night): lit windows, streetlights, headlights. */
  night: number;
  bloomStrength: number;
  bloomThreshold: number;
}

export const LIGHTING: Record<TimeOfDay, LightingPreset> = {
  morning: {
    skyTop: '#8fb6e8',
    skyHorizon: '#f3dcc0',
    fogColor: '#dfe2e2',
    fogNear: 120,
    fogFar: 750,
    sunColor: '#ffe2b8',
    sunIntensity: 1.7,
    sunElevation: 18,
    sunAzimuth: 100,
    hemiSky: '#dbe6f5',
    hemiGround: '#5f6a55',
    hemiIntensity: 1.3,
    night: 0,
    bloomStrength: 0,
    bloomThreshold: 1,
  },
  afternoon: {
    skyTop: '#6f9fdc',
    skyHorizon: '#cfe1f2',
    fogColor: '#c6d6e6',
    fogNear: 160,
    fogFar: 900,
    sunColor: '#fff3de',
    sunIntensity: 2,
    sunElevation: 52,
    sunAzimuth: 200,
    hemiSky: '#e4eeff',
    hemiGround: '#5f6b52',
    hemiIntensity: 1.4,
    night: 0,
    bloomStrength: 0,
    bloomThreshold: 1,
  },
  sunset: {
    skyTop: '#4d5d9c',
    skyHorizon: '#f39a6b',
    fogColor: '#c99586',
    fogNear: 110,
    fogFar: 700,
    sunColor: '#ffa36b',
    sunIntensity: 1.6,
    sunElevation: 7,
    sunAzimuth: 265,
    hemiSky: '#c9a7c7',
    hemiGround: '#4d4652',
    hemiIntensity: 1.1,
    night: 0.35,
    bloomStrength: 0.25,
    bloomThreshold: 0.85,
  },
  night: {
    skyTop: '#060b1a',
    skyHorizon: '#1d2a48',
    fogColor: '#111a2e',
    fogNear: 90,
    fogFar: 650,
    sunColor: '#9fb4ff',
    sunIntensity: 0.35,
    sunElevation: 40,
    sunAzimuth: 150,
    hemiSky: '#3a4a75',
    hemiGround: '#151a24',
    hemiIntensity: 0.7,
    night: 1,
    bloomStrength: 0.45,
    bloomThreshold: 0.75,
  },
};

/**
 * Night in a ready-made neon city (the 'neonNight' look). The haze is thinner and the
 * view much longer than the classic night, so the whole skyline shows from the bridge,
 * and the sky glows faintly purple near the horizon, as it does over a real city.
 */
export const NEON_NIGHT: LightingPreset = {
  skyTop: '#04060e',
  skyHorizon: '#2b2452',
  fogColor: '#16152b',
  fogNear: 140,
  fogFar: 1700,
  sunColor: '#93a8ff',
  sunIntensity: 0.3,
  sunElevation: 32,
  sunAzimuth: 20,
  hemiSky: '#4c568c',
  hemiGround: '#1b1d2b',
  hemiIntensity: 0.9,
  night: 1,
  bloomStrength: 0.5,
  bloomThreshold: 0.72,
};

/** Unit vector pointing from the ground towards the sun, in world coordinates. */
export function sunDirection(preset: LightingPreset): THREE.Vector3 {
  const el = THREE.MathUtils.degToRad(preset.sunElevation);
  const az = THREE.MathUtils.degToRad(preset.sunAzimuth);
  // Azimuth from north (−z) clockwise towards east (+x).
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

/** Radius of the sky dome's sphere (m). */
export const SKY_RADIUS = 1200;

/**
 * A big sphere around the camera with a vertical gradient and a soft sun glow.
 * Drawn behind everything and unaffected by fog.
 */
export class SkyDome {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = {
    top: { value: new THREE.Color() },
    horizon: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    sunColor: { value: new THREE.Color() },
  };

  constructor() {
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 top;
        uniform vec3 horizon;
        uniform vec3 sunDir;
        uniform vec3 sunColor;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, 0.0, 1.0);
          vec3 color = mix(horizon, top, pow(h, 0.6));
          float glow = pow(max(dot(normalize(vDir), sunDir), 0.0), 64.0);
          color += sunColor * glow * 0.6;
          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 32, 16), material);
    this.mesh.renderOrder = -1;
    this.mesh.frustumCulled = false;
  }

  apply(preset: LightingPreset): void {
    this.uniforms.top.value.set(preset.skyTop);
    this.uniforms.horizon.value.set(preset.skyHorizon);
    this.uniforms.sunDir.value.copy(sunDirection(preset));
    this.uniforms.sunColor.value.set(preset.sunColor);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
