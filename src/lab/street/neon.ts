import * as THREE from 'three';
import { toWorld } from '../../render/coords';
import { SIGN_NAMES, type SignPlacement } from './layout';
import { nightUniforms } from './materials';

/**
 * Neon signs, generated in code. Every shop name is drawn once into a texture atlas
 * as glass tubes (the letter outlines) with a soft halo: tubes in the red channel,
 * halo in the green one. The shader colours them, so one atlas serves every colour,
 * and the tube's core comes out almost white the way real neon does.
 *
 * All sign faces are merged into one mesh (one draw call), drawn additively (light
 * adds up, nothing to sort). Each sign breathes slowly; a few old ones fade down now
 * and then. No strobing: the street should stay calm.
 */

export const NEON_COLORS = ['#ff2bd6', '#1ee8ff', '#ffb020', '#ff3048', '#9d6bff'].map(
  (c) => new THREE.Color(c),
);

/** Atlas: horizontal names in 512×128 cells (4 × 4), vertical ones in 128×512 cells. */
const CELL_W = 512;
const CELL_H = 128;
const ATLAS = 2048;
const ATLAS_HEIGHT = 1024;

export interface NeonSigns {
  group: THREE.Group;
  /** Where each sign's light comes from, and its colour (for lights and reflections). */
  sources: { pos: THREE.Vector3; color: THREE.Color; size: number }[];
  dispose(): void;
}

export function buildNeonSigns(signs: readonly SignPlacement[]): NeonSigns {
  const atlas = drawAtlas();
  const faces = new FaceBuilder();
  const panels = new FaceBuilder();
  const sources: NeonSigns['sources'] = [];

  for (const sign of signs) {
    const color = NEON_COLORS[sign.color] as THREE.Color;
    const [x, , z] = toWorld(sign.pos);
    const base = new THREE.Vector3(x, sign.base, z);
    const normal = new THREE.Vector3(Math.cos(sign.facing), 0, -Math.sin(sign.facing));
    const vertical = sign.kind === 'blade';
    const uv = cellRect(sign.label, vertical);
    // Dark backing panel just behind the glowing face.
    const depth = vertical ? 0.2 : 0.12;
    panels.box(base, normal, sign.width + 0.2, sign.height + 0.2, depth, -depth / 2 - 0.01);
    faces.face(base, normal, sign.width, sign.height, 0.02, uv, color, sign.phase);
    // Blades and rooftop signs can be read from both sides.
    if (sign.kind !== 'board') {
      faces.face(
        base,
        normal.clone().negate(),
        sign.width,
        sign.height,
        0.02 + depth,
        uv,
        color,
        sign.phase,
      );
    }
    sources.push({
      pos: base
        .clone()
        .addScaledVector(normal, 0.3)
        .setY(sign.base + sign.height / 2),
      color,
      size: Math.max(sign.width, sign.height),
    });
  }

  const material = new THREE.ShaderMaterial({
    uniforms: { uAtlas: { value: atlas }, uTime: nightUniforms.uTime, ...THREE.UniformsLib.fog },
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
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vPhase;
      #include <fog_pars_fragment>
      void main() {
        vec2 tube = texture2D(uAtlas, vUv).rg;
        // Slow breathing, 6 to 10 s per cycle, a few percent deep.
        float period = 6.0 + 4.0 * vPhase;
        float bright = 0.93 + 0.07 * sin(6.2832 * (uTime / period + vPhase));
        // About one sign in eight is an old one that sometimes fades down for a moment.
        if (vPhase > 0.875) {
          float dip = smoothstep(0.985, 1.0, sin(uTime * 0.37 + vPhase * 40.0));
          bright *= 1.0 - 0.55 * dip;
        }
        vec3 core = mix(vColor, vec3(1.0), 0.55);
        vec3 light = (vColor * tube.g * 1.4 + core * tube.r * 3.2) * bright;
        gl_FragColor = vec4(light, 1.0);
        // Additive: fog fades the sign toward black, i.e. adds nothing.
        #ifdef FOG_EXP2
          float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
          gl_FragColor.rgb *= 1.0 - fogFactor;
        #endif
      }`,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    fog: true,
  });
  const glow = new THREE.Mesh(faces.geometry(), material);
  glow.name = 'neon';
  const panelMaterial = new THREE.MeshStandardMaterial({
    color: '#0c0d10',
    roughness: 0.6,
    metalness: 0.4,
  });
  const backing = new THREE.Mesh(panels.geometry(), panelMaterial);
  backing.name = 'neon-panels';

  const group = new THREE.Group();
  group.add(backing, glow);
  return {
    group,
    sources,
    dispose: () => {
      atlas.dispose();
      glow.geometry.dispose();
      material.dispose();
      backing.geometry.dispose();
      panelMaterial.dispose();
    },
  };
}

/** UV rectangle [u0, v0, u1, v1] of a name's cell in the atlas. */
function cellRect(label: number, vertical: boolean): [number, number, number, number] {
  // Texture v runs bottom (0) to top (1); canvas rows run top to bottom.
  if (vertical) {
    // Vertical cells fill the bottom half of the canvas.
    const u0 = (label * CELL_H) / ATLAS;
    return [u0, 0, u0 + CELL_H / ATLAS, 0.5];
  }
  const col = label % 4;
  const row = Math.floor(label / 4);
  const u0 = (col * CELL_W) / ATLAS;
  const top = (row * CELL_H) / ATLAS_HEIGHT;
  return [u0, 1 - top - CELL_H / ATLAS_HEIGHT, u0 + CELL_W / ATLAS, 1 - top];
}

/** Draws every name twice (across, and letters stacked for blade signs). */
function drawAtlas(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS;
  canvas.height = ATLAS_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'lighter';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  SIGN_NAMES.forEach((name, i) => {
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
    const letters = name.replace(/ /g, '').slice(0, 8);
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

/** Collects sign faces and panels into one geometry. */
class FaceBuilder {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];
  private readonly phases: number[] = [];
  private readonly normals: number[] = [];
  private readonly indices: number[] = [];

  /** A sign face: bottom-centre `base`, facing `normal`, pushed `offset` m forward. */
  face(
    base: THREE.Vector3,
    normal: THREE.Vector3,
    width: number,
    height: number,
    offset: number,
    [u0, v0, u1, v1]: [number, number, number, number],
    color: THREE.Color,
    phase: number,
  ): void {
    // Right as seen by someone reading the sign (looking along −normal).
    const right = new THREE.Vector3(normal.z, 0, -normal.x);
    const o = base.clone().addScaledVector(normal, offset);
    const corner = (sx: number, sy: number) =>
      o
        .clone()
        .addScaledVector(right, sx * width * 0.5)
        .setY(o.y + sy * height);
    const first = this.positions.length / 3;
    const quad = [corner(-1, 0), corner(1, 0), corner(1, 1), corner(-1, 1)];
    const uv = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    quad.forEach((p, i) => {
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(normal.x, normal.y, normal.z);
      this.uvs.push(...(uv[i] as number[]));
      this.colors.push(color.r, color.g, color.b);
      this.phases.push(phase);
    });
    this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  /** A thin box behind a sign face (its back pushed `offset` from the base line). */
  box(
    base: THREE.Vector3,
    normal: THREE.Vector3,
    width: number,
    height: number,
    depth: number,
    offset: number,
  ): void {
    const black = new THREE.Color(0, 0, 0);
    const rect: [number, number, number, number] = [0, 0, 0, 0];
    const lift = base.clone().setY(base.y - 0.1);
    const right = new THREE.Vector3(normal.z, 0, -normal.x);
    const centre = lift.clone().addScaledVector(normal, offset);
    this.face(centre, normal, width, height, depth / 2, rect, black, 0);
    this.face(centre, normal.clone().negate(), width, height, depth / 2, rect, black, 0);
    this.face(centre, right, depth, height, width / 2, rect, black, 0);
    this.face(centre, right.clone().negate(), depth, height, width / 2, rect, black, 0);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setAttribute('phase', new THREE.Float32BufferAttribute(this.phases, 1));
    g.setIndex(this.indices);
    g.computeBoundingSphere();
    return g;
  }
}
