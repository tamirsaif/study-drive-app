import * as THREE from 'three';

/**
 * Building walls with windows, drawn by the GPU instead of from image textures.
 *
 * Windows are laid out in world coordinates (one every 3 m across, one floor every
 * 3.2 m), so every building gets correctly sized windows no matter how wide or tall it
 * is. At night a random mix of them glows warm. It's a small addition to Three.js's
 * standard Lambert material, so lighting, shadows and fog all still work.
 */

const WINDOW_WIDTH = 3;
const FLOOR_HEIGHT = 3.2;
/** Share of windows lit at full night. */
const LIT_SHARE = 0.42;

export interface BuildingMaterial {
  material: THREE.MeshLambertMaterial;
  /** 0 (day) to 1 (night): how many windows glow and how bright. */
  setNight(night: number): void;
}

export function createBuildingMaterial(groundHeight: number): BuildingMaterial {
  const night = { value: 0 };
  const material = new THREE.MeshLambertMaterial();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 wp = vec4(transformed, 1.0);
        vec3 wn = objectNormal;
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          wn = mat3(instanceMatrix) * wn;
        #endif
        vWorldPos = (modelMatrix * wp).xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * wn);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNight;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        float windowHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 windowGlow = vec3(0.0);
        if (abs(vWorldNormal.y) > 0.5) {
          // Roofs: a little darker than the walls, no windows.
          diffuseColor.rgb *= 0.78;
        } else {
          // Walls: pick the horizontal axis that runs along this face.
          float u = abs(vWorldNormal.x) > abs(vWorldNormal.z) ? vWorldPos.z : vWorldPos.x;
          float v = vWorldPos.y - ${groundHeight.toFixed(3)};
          vec2 cell = vec2(u / ${WINDOW_WIDTH.toFixed(1)}, v / ${FLOOR_HEIGHT.toFixed(1)});
          vec2 inCell = fract(cell);
          bool isWindow = inCell.x > 0.18 && inCell.x < 0.82 && inCell.y > 0.32 && inCell.y < 0.8
            && v > 1.0;
          if (isWindow) {
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.25, 0.32), 0.72);
            // Each window gets its own random number; at night some of them are lit.
            vec2 id = floor(cell) + floor(vWorldNormal.xz * 3.0) * 17.0;
            float r = windowHash(id);
            if (r < ${LIT_SHARE.toFixed(2)} * uNight) {
              windowGlow = vec3(1.0, 0.76, 0.45) * (0.45 + 0.35 * windowHash(id + 3.1)) * uNight;
            }
          }
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += windowGlow;`,
      );
  };
  // Shares one compiled program between all materials made here.
  material.customProgramCacheKey = () => `building-windows-${groundHeight}`;
  return {
    material,
    setNight(value) {
      night.value = value;
    },
  };
}
