import * as THREE from 'three';

/**
 * Night shaders for the street lab, each a small addition to Three.js's standard
 * physically based material (so lights, reflections and fog keep working):
 * - facades get windows: dark glass that reflects the sky, some lit from inside,
 * - shop glass glows with the light of the shop behind it,
 * - the ground gets wet: darker, shinier, with mirror-like puddles.
 *
 * Shared values (time, wetness) live in one uniforms object, so changing it once
 * updates every material.
 */

export const nightUniforms = {
  uTime: { value: 0 },
  /** 0 = dry, 1 = soaked. */
  uWet: { value: 1 },
  /** Brightness of lit windows and shops. */
  uGlow: { value: 1 },
};

/** Value noise and a few octaves of it, for puddles and variety. Plain GLSL. */
export const NOISE_GLSL = /* glsl */ `
  float labHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float labNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(labHash(i), labHash(i + vec2(1.0, 0.0)), u.x),
               mix(labHash(i + vec2(0.0, 1.0)), labHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float labFbm(vec2 p) {
    return 0.55 * labNoise(p) + 0.3 * labNoise(p * 2.1 + 3.7) + 0.15 * labNoise(p * 4.3 + 9.1);
  }
  // 0 on dry tarmac, 1 in a puddle. Puddles are a few meters across.
  float labPuddle(vec2 xz) {
    return smoothstep(0.56, 0.66, labFbm(xz * 0.16));
  }
`;

/** World position, world normal and a per-instance random number for the fragment shader. */
const WORLD_VARYINGS = /* glsl */ `
  varying vec3 vLabWorld;
  varying vec3 vLabNormal;
  varying float vLabSeed;
`;

const WORLD_VERTEX = /* glsl */ `
  vec4 labWorld = vec4(transformed, 1.0);
  vec3 labN = objectNormal;
  vLabSeed = 0.0;
  #ifdef USE_INSTANCING
    labWorld = instanceMatrix * labWorld;
    labN = mat3(instanceMatrix) * labN;
    vLabSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
  #endif
  labWorld = modelMatrix * labWorld;
  vLabWorld = labWorld.xyz;
  vLabNormal = normalize(mat3(modelMatrix) * labN);
`;

/**
 * Texture coordinates from the world position (1 repeat per `scale` meters), so a
 * stretched building never stretches its concrete. Walls use (along the wall, up);
 * roofs use the ground plane.
 */
const WORLD_UV = /* glsl */ `
  vec2 labUv = abs(vLabNormal.y) > 0.5
    ? vLabWorld.xz
    : vec2(dot(vLabWorld.xz, vec2(-vLabNormal.z, vLabNormal.x)), vLabWorld.y);
  labUv /= LAB_UV_SCALE;
  #ifdef USE_MAP
    vMapUv = labUv;
  #endif
  #ifdef USE_NORMALMAP
    vNormalMapUv = labUv;
  #endif
  #ifdef USE_ROUGHNESSMAP
    vRoughnessMapUv = labUv;
  #endif
  #ifdef USE_METALNESSMAP
    vMetalnessMapUv = labUv;
  #endif
`;

function addWorldVaryings(
  shader: THREE.WebGLProgramParametersWithUniforms,
  uvScale: number | null,
): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>\n${WORLD_VARYINGS}\n#define LAB_UV_SCALE ${(uvScale ?? 1).toFixed(2)}`,
    )
    .replace(
      '#include <project_vertex>',
      `#include <project_vertex>\n${WORLD_VERTEX}\n${uvScale !== null ? WORLD_UV : ''}`,
    );
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <common>',
    `#include <common>\n${WORLD_VARYINGS}\n${NOISE_GLSL}`,
  );
}

/** Colours of rooms seen through windows: mostly warm homes, some offices, a few TVs. */
const WINDOW_TINTS_GLSL = /* glsl */ `
  vec3 labRoomColor(float h) {
    if (h < 0.45) return vec3(1.0, 0.68, 0.40);
    if (h < 0.75) return vec3(1.0, 0.86, 0.68);
    if (h < 0.92) return vec3(0.70, 0.84, 1.0);
    if (h < 0.96) return vec3(0.30, 0.90, 1.0);
    return vec3(1.0, 0.35, 0.80);
  }
`;

export interface WindowStyle {
  /** Window spacing across (m) and floor height (m). */
  cellWidth: number;
  floorHeight: number;
  /** Window size as a share of its cell, horizontally and vertically. */
  openX: number;
  openY: number;
  /** Share of windows with the light on. */
  litShare: number;
  /** Wall darkening at night (the concrete texture is a daylight photo). */
  wallTint: number;
}

export const FACADE_WINDOWS: WindowStyle = {
  cellWidth: 3,
  floorHeight: 3.2,
  openX: 0.6,
  openY: 0.55,
  litShare: 0.26,
  wallTint: 0.35,
};

export const CURTAIN_WINDOWS: WindowStyle = {
  cellWidth: 1.5,
  floorHeight: 3.6,
  openX: 0.9,
  openY: 0.78,
  litShare: 0.28,
  wallTint: 1,
};

/**
 * Windows drawn by the shader in world space, so every building gets correctly sized
 * windows however it's stretched. Far away, where a window is smaller than a pixel,
 * the pattern fades to its average to avoid shimmering.
 */
export function addWindows(material: THREE.MeshStandardMaterial, style: WindowStyle): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGlow = nightUniforms.uGlow;
    addWorldVaryings(shader, 4);
    const f = (x: number) => x.toFixed(3);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uGlow;\n${WINDOW_TINTS_GLSL}`)
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        if (abs(vLabNormal.y) < 0.5) {
          vec2 wall = vec2(dot(vLabWorld.xz, vec2(-vLabNormal.z, vLabNormal.x)), vLabWorld.y);
          vec2 cell = wall / vec2(${f(style.cellWidth)}, ${f(style.floorHeight)});
          vec2 id = floor(cell);
          vec2 p = fract(cell) - 0.5;
          vec2 half_ = vec2(${f(style.openX / 2)}, ${f(style.openY / 2)});
          vec2 aa = fwidth(cell) * 1.2;
          vec2 edge = 1.0 - smoothstep(half_ - aa, half_ + aa, abs(p));
          float window_ = edge.x * edge.y;
          // Far away: fade to the average so the grid doesn't shimmer.
          float far = smoothstep(0.25, 0.7, max(aa.x, aa.y));
          window_ = mix(window_, ${f(style.openX * style.openY)}, far);
          // Each facade of each building gets its own pattern.
          float facadeId = floor(dot(vLabNormal.xz, vec2(3.0, 7.0)) + 10.0) + vLabSeed * 97.0;
          float h = labHash(id + facadeId * 13.17);
          float lit = step(1.0 - ${f(style.litShare)}, labHash(id * 1.37 + facadeId));
          lit = mix(lit, ${f(style.litShare)}, far);
          // Rooms are brighter near the ceiling; blinds dim some of them.
          float room = 0.65 + 0.35 * smoothstep(-0.3, 0.3, p.y);
          room *= labHash(id + 5.1) < 0.3 ? 0.45 : 1.0;
          diffuseColor.rgb *= mix(${f(style.wallTint)}, 0.15, window_);
          roughnessFactor = mix(roughnessFactor, 0.06, window_);
          metalnessFactor = mix(metalnessFactor, 0.2, window_);
          totalEmissiveRadiance += labRoomColor(h) * (window_ * lit * room * 1.4 * uGlow);
        }`,
      );
  };
  material.customProgramCacheKey = () => `windows-${style.cellWidth}-${style.openX}`;
  material.needsUpdate = true;
}

/** Street-level shop windows: the shop's light behind dark, reflective glass. */
export function addShopGlow(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGlow = nightUniforms.uGlow;
    addWorldVaryings(shader, null);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uGlow;\n${WINDOW_TINTS_GLSL}`)
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        // One colour per shop, from a few meters of frontage at a time.
        float along = dot(vLabWorld.xz, vec2(-vLabNormal.z, vLabNormal.x));
        float shop = floor(along / 6.0) + vLabSeed * 31.0;
        float h = labHash(vec2(shop, 2.7));
        float open_ = step(0.18, labHash(vec2(shop, 8.1)));
        // Ceiling lights: brighter toward the top of the window.
        float y = vLabWorld.y;
        float ceiling = 0.35 + 0.65 * smoothstep(0.3, 3.2, y);
        // Window frames every 1.6 m, a dark kick plate at the bottom, and a dim
        // fascia band above the glass where a shop's sign would go.
        float frame = step(0.05, fract(along / 1.6));
        float base_ = smoothstep(0.5, 0.8, y);
        float fascia = 1.0 - 0.85 * step(3.3, y);
        // Shelves and people inside break up the light a little.
        float inside = 0.7 + 0.3 * labNoise(vec2(along * 1.3, y * 2.0));
        float glow = open_ * ceiling * frame * base_ * fascia * inside;
        diffuseColor.rgb *= 1.0 - frame * base_ * 0.6;
        totalEmissiveRadiance += labRoomColor(h * 0.92) * (glow * 0.55 * uGlow);
        `,
      );
  };
  material.customProgramCacheKey = () => 'shop-glow';
  material.needsUpdate = true;
}

/**
 * Wet ground: rain darkens the surface and makes it shinier; in puddles it's nearly
 * a mirror and the bumps (normal map) flatten out, because water fills them.
 */
export function addWetness(
  material: THREE.MeshStandardMaterial,
  puddles: number,
  uvScale: number,
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = nightUniforms.uWet;
    addWorldVaryings(shader, uvScale);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uWet;`)
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        float labPud = labPuddle(vLabWorld.xz) * ${puddles.toFixed(2)} * uWet;
        roughnessFactor *= mix(1.0, 0.42, uWet);
        roughnessFactor = mix(roughnessFactor, 0.03, labPud);
        diffuseColor.rgb *= mix(1.0, 0.5, uWet) * (1.0 - 0.35 * labPud);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        THREE.ShaderChunk.normal_fragment_maps.replace(
          'mapN.xy *= normalScale;',
          'mapN.xy *= normalScale * (1.0 - 0.9 * labPud);',
        ),
      );
  };
  material.customProgramCacheKey = () => `wet-${puddles}-${uvScale}`;
  material.needsUpdate = true;
}
