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
 * Walls have a surface too: lap siding on houses, brick on apartments, stone panels on
 * shops and offices, cladding lines on towers, with a little grime and weathering.
 * Windows have frames, sills and glazing bars, curtains in some, and glass that
 * mirrors the sky (more so at a glancing angle, like real glass). All of it is worked
 * out per pixel, so it costs no triangles; fine detail fades out with distance.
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

/**
 * The sky that window glass reflects, shared by every building material. Set it with
 * setBuildingSky whenever the time of day or weather changes.
 */
const skyTop = { value: new THREE.Color('#8fb6e8') };
const skyHorizon = { value: new THREE.Color('#dfe6ee') };

export function setBuildingSky(top: string, horizon: string): void {
  skyTop.value.set(top);
  skyHorizon.value.set(horizon);
}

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
    shader.uniforms.uSkyTop = skyTop;
    shader.uniforms.uSkyHorizon = skyHorizon;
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
        uniform vec3 uSkyTop;
        uniform vec3 uSkyHorizon;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vStyle;
        varying float vSeed;
        varying float vRoofY;
        float windowHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        // Smooth random patches (value noise), for stains and weathering.
        float patchNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = windowHash(i);
          float b = windowHash(i + vec2(1.0, 0.0));
          float c = windowHash(i + vec2(0.0, 1.0));
          float d = windowHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        // 1 inside a band [lo, hi] of a repeating 0..1 coordinate, with soft edges.
        float band(float f, float lo, float hi, float aa) {
          return smoothstep(lo - aa, lo + aa, f) * (1.0 - smoothstep(hi - aa, hi + aa, f));
        }
        // What a wall is made of, as a brightness change: lap siding on houses, brick
        // on apartments, stone panels on shops and offices, panel lines on towers.
        // 'fine' fades the pattern out where it would be smaller than a pixel or two.
        float wallTexture(float u, float v, float style, float face, float fine) {
          if (fine <= 0.0) return 1.0;
          float shade = 1.0;
          if (style < 0.5) {
            // Each board is a touch darker along its lower edge, where it overlaps.
            float b = fract(v / 0.3);
            shade = 0.84 + 0.16 * smoothstep(0.0, 0.3, b);
          } else if (style < 1.5) {
            // Rows of bricks, every other row shifted half a brick, pale mortar between.
            vec2 bc = vec2(u / 0.56, v / 0.21);
            bc.x += 0.5 * mod(floor(bc.y), 2.0);
            vec2 bf = fract(bc);
            vec2 aa = fwidth(bc);
            float brick = smoothstep(0.1 - aa.y, 0.1 + aa.y, bf.y)
              * smoothstep(0.05 - aa.x, 0.05 + aa.x, bf.x);
            float tint = 0.88 + 0.22 * windowHash(floor(bc) + face);
            shade = mix(1.28, tint, brick);
          } else if (style < 2.5) {
            // Big stone or concrete panels, each its own shade, with dark joints.
            vec2 pc = vec2(u / 1.5, v / 1.07);
            vec2 pf = fract(pc);
            vec2 aa = fwidth(pc);
            float joint = smoothstep(0.025 - aa.x, 0.025 + aa.x, pf.x)
              * smoothstep(0.035 - aa.y, 0.035 + aa.y, pf.y);
            shade = (0.93 + 0.12 * windowHash(floor(pc) + face)) * mix(0.72, 1.0, joint);
          } else {
            // Cladding between the glass: thin horizontal lines.
            float l = fract(v / 0.875);
            shade = mix(0.82, 1.0, smoothstep(0.0, 0.08 + fwidth(v / 0.875), l));
          }
          return mix(1.0, shade, fine);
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

          // How big a pixel is on the wall here (m): fine detail fades out before it
          // gets small enough to shimmer.
          float pixel = max(fwidth(u), fwidth(v));
          float fine = 1.0 - smoothstep(0.035, 0.1, pixel);

          // The sky mirrored in glass: brighter and clearer at a glancing angle, like
          // real windows (the Fresnel effect). Looking down at it shows the ground.
          vec3 n = normalize(vWorldNormal);
          vec3 view = normalize(vWorldPos - cameraPosition);
          vec3 r = reflect(view, n);
          vec3 mirrored = r.y > 0.0
            ? mix(uSkyHorizon, uSkyTop, sqrt(r.y))
            : uSkyHorizon * 0.32;
          float glance = 1.0 - clamp(dot(-view, n), 0.0, 1.0);
          float fresnel = 0.16 + 0.84 * glance * glance * glance;
          // At night the windows' own light matters more than the dark sky in them.
          float mirror = fresnel * (0.55 - 0.45 * uNight);

          // What the wall is made of, a little grime toward the street, and soft
          // patches so no wall is one flat colour.
          float wall = wallTexture(u, v, vStyle, face, fine);
          wall *= 0.9 + 0.14 * patchNoise(vec2(u, v * 1.6) / 5.0 + face);
          wall *= mix(0.8, 1.0, smoothstep(0.0, 2.2, v));
          float below = vRoofY - vWorldPos.y;
          if (!tower) {
            // A pale coping along the top of the wall, with a shadow line under it.
            wall *= below < 0.45 ? 1.12 : (below < 0.6 ? 0.82 : 1.0);
          }
          diffuseColor.rgb *= wall;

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
            windowGlow += mirrored * (pane * mirror * 0.8);
          } else {
            vec2 cell = vec2(u, v - street + 1.0) / cellSize;
            vec2 id = floor(cell);
            vec2 q = fract(cell) - vec2(0.5, 0.55);
            vec2 p = abs(q);
            vec2 half_ = open_ * 0.5;
            // Soft window edges; far away, fade to the average so nothing shimmers.
            vec2 aa = fwidth(cell) * 1.2;
            vec2 edge = 1.0 - smoothstep(half_ - aa, half_ + aa, p);
            float far = smoothstep(0.25, 0.7, max(aa.x, aa.y));
            float glassArea = edge.x * edge.y * step(0.6, v);
            float window_ = mix(glassArea, open_.x * open_.y, far) * step(0.6, v);

            // A frame round each window and a sill under it (in meters, turned into
            // the cell's units), plus glazing bars across the glass.
            vec2 frameW = vec2(tower ? 0.05 : 0.09) / cellSize;
            vec2 outer = 1.0 - smoothstep(half_ + frameW - aa, half_ + frameW + aa, p);
            float frame = (outer.x * outer.y - edge.x * edge.y) * step(0.6, v);
            float sillH = 0.11 / cellSize.y;
            float sill = tower ? 0.0
              : band(-q.y, half_.y + frameW.y, half_.y + frameW.y + sillH, aa.y)
                * (1.0 - smoothstep(half_.x + frameW.x * 2.0 - aa.x,
                                    half_.x + frameW.x * 2.0 + aa.x, p.x));
            float barW = (tower ? 0.03 : 0.035) / cellSize.x;
            float bars = 1.0 - smoothstep(barW - aa.x, barW + aa.x, p.x);
            if (house) bars = max(bars, 1.0 - smoothstep(barW - aa.y, barW + aa.y, abs(q.y - half_.y * 0.35)));
            bars *= glassArea * (1.0 - far);
            // Rain leaves faint dark streaks running down from the sills.
            float streak = tower ? 0.0
              : step(0.55, windowHash(vec2(floor(u / 0.22), id.x + face)))
                * (1.0 - smoothstep(0.0, 0.35, -q.y - half_.y - frameW.y - sillH))
                * step(half_.y + frameW.y + sillH, -q.y)
                * step(p.x, half_.x) * fine;
            diffuseColor.rgb *= 1.0 - 0.12 * streak;

            float lit = step(1.0 - litShare * uNight, windowHash(id + face));
            lit = mix(lit, litShare * uNight, far);
            // Blinds dim some rooms; each room has its own colour.
            float room = windowHash(id * 1.7 + face) < 0.3 ? 0.45 : 1.0;
            // By day some windows show curtains or blinds, the rest dark rooms; every
            // pane is a slightly different shade, as real glass catches light unevenly.
            float pick = windowHash(id * 2.3 + face);
            vec3 glass = tower ? vec3(0.13, 0.18, 0.26) : vec3(0.2, 0.25, 0.32);
            glass *= 0.75 + 0.5 * windowHash(id + face * 0.7);
            float curtain = tower ? 0.0
              : step(0.62, pick) * smoothstep(-0.05, 0.05, q.y + half_.y * (0.2 + 0.6 * windowHash(id + 3.1)));
            glass = mix(glass, vec3(0.55, 0.5, 0.44), curtain * 0.7 * (1.0 - far));

            vec3 frameColor = tower ? vec3(0.32, 0.35, 0.4)
              : (house ? vec3(0.86, 0.85, 0.81) : (shops ? vec3(0.24, 0.25, 0.27) : vec3(0.78, 0.76, 0.71)));
            float frameShow = (1.0 - far) * fine;
            diffuseColor.rgb = mix(diffuseColor.rgb, frameColor, frame * frameShow);
            diffuseColor.rgb = mix(diffuseColor.rgb, frameColor * 1.05, sill * frameShow);
            diffuseColor.rgb = mix(diffuseColor.rgb, glass, 0.82 * window_);
            diffuseColor.rgb = mix(diffuseColor.rgb, frameColor, bars);
            float paneReflect = mirror * (0.7 + 0.6 * windowHash(id * 3.7 + face));
            windowGlow = roomColor(windowHash(id + face * 1.3))
              * (window_ * lit * room * (tower ? 0.62 : 0.72) * uNight)
              * (1.0 - bars);
            windowGlow += mirrored * (window_ * (1.0 - bars) * (1.0 - curtain * 0.6) * paneReflect);

            // Towers: on about half of them, a thin line of light just under the roof,
            // breathing slowly (never flashing).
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
