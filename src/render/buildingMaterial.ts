import * as THREE from 'three';
import type { District } from '../sim/city/districts';

/**
 * Building walls with windows and shopfronts, drawn by the GPU instead of from image
 * textures.
 *
 * Windows are laid out in world coordinates, so every building gets correctly sized
 * windows no matter how wide or tall it is. Each district has its own style: houses
 * and apartments have separate windows, shops have a glass shopfront at street level,
 * and downtown towers are mostly glass with a thin line of light round the roof at
 * night. Far away, where a window is smaller than a pixel, the pattern fades to its
 * average so the skyline doesn't shimmer.
 *
 * It's a small addition to Three.js's standard Lambert material, so lighting, shadows
 * and fog all still work.
 */

/** The style number each district's buildings are drawn with (see the shader). */
export const BUILDING_STYLE: Record<District, number> = {
  suburban: 0,
  residential: 1,
  commercial: 2,
  downtown: 3,
};

export interface BuildingMaterial {
  material: THREE.MeshLambertMaterial;
  /** 0 (day) to 1 (night): how many windows glow and how bright. */
  setNight(night: number): void;
  /** Seconds, for the slow breathing of the roof lights. */
  setTime(time: number): void;
}

/**
 * `fixedStyle` draws every building with one style. Without it, each instance's style
 * comes from an `aStyle` attribute on the geometry (see BUILDING_STYLE).
 */
export function createBuildingMaterial(
  groundHeight: number,
  fixedStyle?: number,
): BuildingMaterial {
  const night = { value: 0 };
  const time = { value: 0 };
  const material = new THREE.MeshLambertMaterial();
  const styleSource = fixedStyle === undefined ? 'aStyle' : fixedStyle.toFixed(1);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${fixedStyle === undefined ? 'attribute float aStyle;' : ''}
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vStyle;
        varying float vSeed;
        varying float vRoofY;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 wp = vec4(transformed, 1.0);
        vec3 wn = objectNormal;
        vSeed = 0.37;
        vRoofY = 1.0e6;
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          wn = mat3(instanceMatrix) * wn;
          // One random number per building, from where it stands.
          vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
          // The boxes are unit cubes: centre height plus half the height is the roof.
          vRoofY = instanceMatrix[3].y + 0.5 * instanceMatrix[1].y;
        #endif
        vWorldPos = (modelMatrix * wp).xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * wn);
        vStyle = ${styleSource};`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNight;
        uniform float uTime;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vStyle;
        varying float vSeed;
        varying float vRoofY;
        float windowHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        // Colours of rooms seen through windows: mostly warm homes, some cooler offices.
        vec3 roomColor(float h) {
          if (h < 0.5) return vec3(1.0, 0.72, 0.42);
          if (h < 0.8) return vec3(1.0, 0.88, 0.7);
          if (h < 0.96) return vec3(0.72, 0.85, 1.0);
          return vec3(0.45, 0.9, 1.0);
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
          bool tower = vStyle > 2.5;
          bool shops = vStyle > 1.5;
          bool house = vStyle < 0.5;
          // Window spacing and size (as a share of its cell) for this style.
          vec2 cellSize = tower ? vec2(2.4, 3.5) : (house ? vec2(3.4, 3.0) : vec2(3.0, 3.2));
          vec2 open_ = tower ? vec2(0.84, 0.66) : (house ? vec2(0.42, 0.5) : vec2(0.6, 0.5));
          float litShare = tower ? 0.5 : (house ? 0.34 : 0.4);
          // Each face of each building gets its own pattern.
          float face = floor(dot(vWorldNormal.xz, vec2(3.0, 7.0)) + 10.0) + vSeed * 97.0;

          float street = shops ? 4.0 : 1.0;
          if (shops && v < street) {
            // Shopfront: big panes between narrow frames, over a low dark base, with
            // a plain band above for the shop's sign. One light colour per shop.
            float shop = floor(u / 7.0) + face * 3.0;
            float frame = step(0.07, fract(u / 2.3)) * step(0.06, fract(u / 7.0));
            float pane = frame * step(0.55, v) * (1.0 - step(3.1, v));
            float isOpen = step(0.22, windowHash(vec2(shop, 8.1)));
            // Lit from the ceiling, so brighter at the top; shelves and people inside
            // break the light up into darker patches lower down.
            float ceiling = 0.2 + 0.8 * smoothstep(0.6, 3.0, v);
            float inside = 0.55 + 0.45 * windowHash(vec2(floor(u / 0.9), floor(v / 1.1) + shop));
            // Warm shop light, a softer white, or now and then a cool one.
            float tint = windowHash(vec2(shop, 2.7));
            vec3 light = tint < 0.55 ? vec3(1.0, 0.66, 0.36)
              : (tint < 0.85 ? vec3(1.0, 0.86, 0.66) : vec3(0.62, 0.86, 1.0));
            diffuseColor.rgb = mix(diffuseColor.rgb * 0.55, vec3(0.1, 0.12, 0.16), pane);
            windowGlow = light * (pane * isOpen * ceiling * inside * 0.48 * uNight);
          } else {
            vec2 cell = vec2(u, v - street + 1.0) / cellSize;
            vec2 id = floor(cell);
            vec2 p = abs(fract(cell) - vec2(0.5, 0.55));
            // Soft window edges; far away, fade to the average so nothing shimmers.
            vec2 aa = fwidth(cell) * 1.2;
            vec2 edge = 1.0 - smoothstep(open_ * 0.5 - aa, open_ * 0.5 + aa, p);
            float far = smoothstep(0.25, 0.7, max(aa.x, aa.y));
            float window_ = mix(edge.x * edge.y, open_.x * open_.y, far) * step(0.6, v);
            float lit = step(1.0 - litShare * uNight, windowHash(id + face));
            lit = mix(lit, litShare * uNight, far);
            // Blinds dim some rooms; each room has its own colour.
            float room = windowHash(id * 1.7 + face) < 0.3 ? 0.45 : 1.0;
            vec3 glass = tower ? vec3(0.13, 0.18, 0.26) : vec3(0.2, 0.25, 0.32);
            diffuseColor.rgb = mix(diffuseColor.rgb, glass, 0.78 * window_);
            windowGlow = roomColor(windowHash(id + face * 1.3))
              * (window_ * lit * room * (tower ? 0.62 : 0.72) * uNight);

            // Towers: on about half of them, a thin line of light just under the roof,
            // breathing slowly (never flashing).
            float below = vRoofY - vWorldPos.y;
            if (tower && below < 1.3 && below > 0.25 && vSeed < 0.5) {
              float breath = 0.9 + 0.1 * sin(uTime * 0.8 + vSeed * 40.0);
              vec3 line = vSeed < 0.2 ? vec3(1.0, 0.3, 0.75)
                : (vSeed < 0.38 ? vec3(0.3, 0.85, 1.0) : vec3(1.0, 0.7, 0.3));
              windowGlow += line * (1.5 * breath * uNight);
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
  // Shares one compiled program between all materials made the same way.
  material.customProgramCacheKey = () => `building-windows-${groundHeight}-${styleSource}`;
  return {
    material,
    setNight(value) {
      night.value = value;
    },
    setTime(value) {
      time.value = value;
    },
  };
}
