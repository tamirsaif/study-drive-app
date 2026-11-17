import * as THREE from 'three';
import { NEON_LABELS, type NeonSign } from '../../sim/city/scenery/neonSigns';
import { toWorld } from '../coords';
import { FaceBuilder, facingVector, type UvRect } from './faceBuilder';

/**
 * Neon shop signs. Each word is drawn once into an atlas as glass tubes (the letter
 * outlines) with a soft halo: tubes in the red channel, halo in the green one. The
 * shader colours them, so one atlas serves every colour, and the tube's core comes out
 * almost white, the way real neon does.
 *
 * All signs are one mesh, drawn additively (light adds up). Each one breathes slowly,
 * on its own rhythm, and never flashes. Adapted from the night street lab
 * (src/lab/street/neon.ts).
 *
 * By day the glow is off, but the sign still reads: a second, ordinary (opaque) face
 * shows the unlit glass tubes in their colour on the dark board, lit by the daylight,
 * the way a real neon sign looks at noon.
 */

export const NEON_COLORS = ['#ff2bd6', '#1ee8ff', '#ffb020', '#ff3048', '#9d6bff'].map(
  (c) => new THREE.Color(c),
);

/** Atlas: words across in 512×128 cells (4 × 4), the same words stacked in 128×512 cells. */
const CELL_W = 512;
const CELL_H = 128;
const ATLAS_W = 2048;
const ATLAS_H = 1024;

export interface NeonView {
  group: THREE.Group;
  setNight(night: number): void;
  update(time: number): void;
  dispose(): void;
}

export function buildNeon(signs: readonly NeonSign[], groundHeight: number): NeonView {
  const atlas = drawAtlas();
  const faces = new FaceBuilder();
  const panels = new FaceBuilder();

  for (const sign of signs) {
    const color = NEON_COLORS[sign.color % NEON_COLORS.length] as THREE.Color;
    const [x, , z] = toWorld(sign.pos);
    const base = new THREE.Vector3(x, groundHeight + sign.base, z);
    const normal = facingVector(sign.facing);
    const upright = sign.kind === 'blade';
    const uv = cellRect(sign.label, upright);
    const depth = upright ? 0.2 : 0.12;
    // A dark backing panel, then the glowing face just in front of it.
    panels.box(base.clone().setY(base.y - 0.1), normal, sign.width + 0.2, sign.height + 0.2, depth);
    faces.face(base, normal, sign.width, sign.height, 0.03, uv, color, sign.phase);
    // Blades stick out from the wall and are read from both sides.
    if (upright) {
      faces.face(
        base,
        normal.clone().negate(),
        sign.width,
        sign.height,
        0.03 + depth,
        uv,
        color,
        sign.phase,
      );
    }
  }

  const uniforms = {
    uAtlas: { value: atlas },
    uTime: { value: 0 },
    uNight: { value: 0 },
    ...THREE.UniformsLib.fog,
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float phase;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vPhase;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vColor = color;
        vPhase = phase;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uTime;
      uniform float uNight;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vPhase;
      #include <fog_pars_fragment>
      void main() {
        vec2 tube = texture2D(uAtlas, vUv).rg;
        // Slow breathing: 6 to 10 s per cycle, only a few percent deep.
        float period = 6.0 + 4.0 * vPhase;
        float bright = 0.93 + 0.07 * sin(6.2832 * (uTime / period + vPhase));
        vec3 core = mix(vColor, vec3(1.0), 0.55);
        vec3 light = (vColor * tube.g * 1.3 + core * tube.r * 2.8) * bright * uNight;
        gl_FragColor = vec4(light, 1.0);
        // Additive light: fog fades it to nothing rather than toward the fog colour.
        #ifdef USE_FOG
          #ifdef FOG_EXP2
            gl_FragColor.rgb *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
          #else
            gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
          #endif
        #endif
      }`,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    fog: true,
  });
  const dayUniforms = {
    uAtlas: { value: atlas },
    uDaylight: { value: 1 },
    ...THREE.UniformsLib.fog,
  };
  const dayMaterial = new THREE.ShaderMaterial({
    uniforms: dayUniforms,
    vertexShader: /* glsl */ `
      attribute vec3 color;
      varying vec2 vUv;
      varying vec3 vColor;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uDaylight;
      varying vec2 vUv;
      varying vec3 vColor;
      #include <fog_pars_fragment>
      void main() {
        vec2 tube = texture2D(uAtlas, vUv).rg;
        // Coloured glass where the tubes run, a dark board elsewhere.
        float glass = smoothstep(0.15, 0.55, tube.r + 0.35 * tube.g);
        vec3 board = vec3(0.035, 0.037, 0.045);
        vec3 tint = mix(vColor, vec3(1.0), 0.25) * 0.75;
        gl_FragColor = vec4(mix(board, tint, glass) * uDaylight, 1.0);
        #include <fog_fragment>
      }`,
    fog: true,
  });
  // Both faces share one geometry; the glow is drawn after, adding its light on top.
  const faceGeometry = faces.geometry();
  const dayFace = new THREE.Mesh(faceGeometry, dayMaterial);
  dayFace.name = 'neon-day';
  const glow = new THREE.Mesh(faceGeometry, material);
  glow.name = 'neon';
  glow.renderOrder = 2;
  const panelMaterial = new THREE.MeshLambertMaterial({ color: '#101116' });
  const backing = new THREE.Mesh(panels.geometry(), panelMaterial);
  backing.name = 'neon-panels';

  const group = new THREE.Group();
  group.add(backing, dayFace, glow);
  return {
    group,
    setNight(night) {
      uniforms.uNight.value = night;
      glow.visible = night > 0.05;
      // Unlit tubes catch the daylight; after dark they fade into the board.
      dayUniforms.uDaylight.value = 1 - 0.85 * night;
    },
    update(time) {
      uniforms.uTime.value = time;
    },
    dispose() {
      atlas.dispose();
      faceGeometry.dispose();
      material.dispose();
      dayMaterial.dispose();
      backing.geometry.dispose();
      panelMaterial.dispose();
    },
  };
}

/** Where a word sits in the atlas: across (boards, roof signs) or stacked (blades). */
function cellRect(label: number, upright: boolean): UvRect {
  // Texture v runs bottom (0) to top (1); canvas rows run top to bottom.
  if (upright) {
    // Stacked words fill the bottom half of the canvas.
    const u0 = (label * CELL_H) / ATLAS_W;
    return [u0, 0, u0 + CELL_H / ATLAS_W, 0.5];
  }
  const col = label % 4;
  const row = Math.floor(label / 4);
  const u0 = (col * CELL_W) / ATLAS_W;
  const top = (row * CELL_H) / ATLAS_H;
  return [u0, 1 - top - CELL_H / ATLAS_H, u0 + CELL_W / ATLAS_W, 1 - top];
}

/** Draws every word twice: across, and with its letters stacked for blade signs. */
function drawAtlas(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'lighter';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  NEON_LABELS.forEach((name, i) => {
    const cx = (i % 4) * CELL_W + CELL_W / 2;
    const cy = Math.floor(i / 4) * CELL_H + CELL_H / 2;
    const size = Math.min(78, (CELL_W * 1.55) / Math.max(4, name.length));
    tube(ctx, (c) => {
      c.font = `600 ${size}px "Avenir Next", "Helvetica Neue", Arial, sans-serif`;
      c.strokeText(name, cx, cy);
    });
    // A frame tube round the board.
    tube(ctx, (c) =>
      c.strokeRect(cx - CELL_W / 2 + 10, cy - CELL_H / 2 + 10, CELL_W - 20, CELL_H - 20),
    );

    const vx = i * CELL_H + CELL_H / 2;
    const letters = name.slice(0, 7);
    const step = (CELL_W - 40) / Math.max(letters.length, 4);
    tube(ctx, (c) => {
      c.font = `700 ${Math.min(84, step * 0.95)}px "Avenir Next", "Helvetica Neue", Arial, sans-serif`;
      [...letters].forEach((ch, k) => c.strokeText(ch, vx, 512 + 20 + step * (k + 0.5)));
    });
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Draws a neon tube: a blurred wide halo (green channel) and a thin core (red). */
function tube(ctx: CanvasRenderingContext2D, draw: (c: CanvasRenderingContext2D) => void): void {
  ctx.save();
  ctx.strokeStyle = 'rgb(0, 255, 0)';
  ctx.shadowColor = 'rgb(0, 255, 0)';
  ctx.shadowBlur = 22;
  ctx.lineWidth = 9;
  draw(ctx);
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgb(255, 0, 0)';
  ctx.lineWidth = 3.5;
  draw(ctx);
  ctx.restore();
}
