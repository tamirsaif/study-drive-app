import * as THREE from 'three';
import type { LightingPreset } from '../environment';
import { sunDirection } from '../environment';

/**
 * The material for every car body. It's the ordinary cheap matte material with two
 * additions, both read from flags stored on the car's shape (see carBody.ts):
 *
 * 1. Paint: only the bodywork takes each car's own colour. Glass, tyres, lamps and
 *    chrome keep theirs. (Normally a per-car colour tints the whole shape.)
 * 2. Gloss: shiny parts mirror the sky. A real mirror image would mean drawing the
 *    scene again; instead the shader works out which way a ray bounces off the
 *    surface and looks up the sky's colour in that direction: blue above, haze at
 *    the horizon, dark ground below, and a glint toward the sun. That costs a few
 *    multiplications per pixel and is what makes paint and glass look real.
 */

/** The sky the cars mirror, shared by every car material so one call updates them all. */
const sky = {
  uCarSkyTop: { value: new THREE.Color('#6f9fdc') },
  uCarHorizon: { value: new THREE.Color('#cfe1f2') },
  uCarGround: { value: new THREE.Color('#2a2c2e') },
  uCarSun: { value: new THREE.Color('#fff3de') },
  uCarSunDir: { value: new THREE.Vector3(0, 1, 0) },
};

/** Matches the cars' reflections to the current sky. */
export function setCarSky(preset: LightingPreset): void {
  sky.uCarSkyTop.value.set(preset.skyTop);
  sky.uCarHorizon.value.set(preset.skyHorizon);
  // The ground's reflection: road-grey, lit by the sky, so it darkens at night.
  sky.uCarGround.value.set(preset.hemiGround).multiplyScalar(0.5 * preset.hemiIntensity);
  sky.uCarSun.value.set(preset.sunColor).multiplyScalar(preset.sunIntensity);
  sky.uCarSunDir.value.copy(sunDirection(preset));
}

/**
 * @param seeThrough for the see-through parts (glass and the soft shadow, see
 *   carBody.ts): blended over what's behind them, using the alpha in their colours.
 * @param doubleSided glass seen from both sides, so the far window tints the view
 *   through the near one.
 */
export function createCarMaterial({
  seeThrough = false,
  doubleSided = false,
}: { seeThrough?: boolean; doubleSided?: boolean } = {}): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: seeThrough,
    depthWrite: !seeThrough,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  if (seeThrough) {
    // Lifted a touch off the road and the body, so the shadow and glass never flicker.
    material.polygonOffset = true;
    material.polygonOffsetFactor = -1;
    material.polygonOffsetUnits = -2;
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sky);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute vec2 carMask;
        varying float vCarGloss;`,
      )
      .replace(
        '#include <color_vertex>',
        /* glsl */ `
        #ifdef USE_COLOR_ALPHA
          vColor = color;
        #else
          vColor = vec4(color, 1.0);
        #endif
        vec3 carPaint = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          carPaint = instanceColor.rgb;
        #endif
        #ifdef USE_BATCHING_COLOR
          carPaint = getBatchingColor(getIndirectIndex(gl_DrawID)).rgb;
        #endif
        // Only the parts flagged as paint take the car's own colour.
        vColor.rgb *= mix(vec3(1.0), carPaint, carMask.x);
        vCarGloss = carMask.y;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform vec3 uCarSkyTop;
        uniform vec3 uCarHorizon;
        uniform vec3 uCarGround;
        uniform vec3 uCarSun;
        uniform vec3 uCarSunDir;
        varying float vCarGloss;`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        {
          vec3 toEye = normalize(vViewPosition);
          // The mirrored ray, turned from camera space back into world space.
          vec3 ray = (vec4(reflect(-toEye, normal), 0.0) * viewMatrix).xyz;
          vec3 mirrored = mix(uCarHorizon, uCarSkyTop, smoothstep(0.0, 0.7, ray.y));
          mirrored = mix(uCarGround, mirrored, smoothstep(-0.12, 0.04, ray.y));
          mirrored += uCarSun * pow(max(dot(ray, uCarSunDir), 0.0), 180.0);
          // Surfaces mirror more at a glancing angle (the Fresnel effect).
          float facing = clamp(dot(toEye, normal), 0.0, 1.0);
          float amount = vCarGloss * (0.1 + 0.75 * pow(1.0 - facing, 3.0));
          outgoingLight = mix(outgoingLight, mirrored, amount);
          // Glass seen at a glancing angle is mostly reflection, so it hides more.
          diffuseColor.a = min(1.0, diffuseColor.a + amount * 0.6);
          // A wide, soft highlight toward the sun: the sheen on a bonnet or roof.
          outgoingLight += vCarGloss * uCarSun * 0.1 * pow(max(dot(ray, uCarSunDir), 0.0), 16.0);
        }
        #include <opaque_fragment>`,
      );
  };
  // All car materials compile to the same program.
  material.customProgramCacheKey = () => 'car-body';
  return material;
}
