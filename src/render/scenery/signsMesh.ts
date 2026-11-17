import * as THREE from 'three';
import type { RoadSign, SignKind } from '../../sim/city/scenery/roadSigns';
import { toWorld } from '../coords';
import { FaceBuilder, facingVector, type UvRect } from './faceBuilder';
import type { SolidBuilder } from './solidBuilder';

/**
 * Road signs. Every different sign text is drawn once into one shared picture (an
 * atlas) with the browser's 2D canvas; each sign in the city is then a rectangle
 * showing its part of that picture. Posts and beams go into the shared scenery mesh.
 */

const ATLAS_SIZE = 2048;
/** Size of each kind of sign in the atlas (pixels) and in the world (m). */
const SHAPES: Record<SignKind, { px: [number, number]; size: [number, number] }> = {
  gantry: { px: [640, 224], size: [6.4, 2.24] },
  guide: { px: [384, 160], size: [2.9, 1.2] },
  speed: { px: [128, 128], size: [0.85, 0.85] },
  street: { px: [320, 64], size: [1.5, 0.3] },
};
const POST = '#5d626c';
/** The plain back of a sign panel. */
const BACK = '#3a3d45';
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

export interface SignsView {
  mesh: THREE.Mesh;
  setNight(night: number): void;
  dispose(): void;
}

export function buildSigns(signs: readonly RoadSign[], solid: SolidBuilder): SignsView {
  const atlas = new Atlas();
  const faces = new FaceBuilder();

  for (const sign of signs) {
    const [x, , z] = toWorld(sign.pos);
    const normal = facingVector(sign.heading);
    const [w, h] = SHAPES[sign.kind].size;
    const at = (height: number) => new THREE.Vector3(x, sign.base + height, z);
    switch (sign.kind) {
      case 'gantry': {
        // Two posts and a beam over the lanes, the sign hung on the beam.
        const across = { x: -Math.sin(sign.heading), y: Math.cos(sign.heading) };
        for (const side of [-1, 1]) {
          const foot = {
            x: sign.pos.x + (across.x * side * sign.span) / 2,
            y: sign.pos.y + (across.y * side * sign.span) / 2,
          };
          solid.box(foot, sign.base, sign.base + 7.9, 0.4, 0.4, sign.heading, POST);
        }
        solid.box(sign.pos, sign.base + 7.3, sign.base + 7.8, 0.4, sign.span, sign.heading, POST);
        solid.box(
          sign.pos,
          sign.base + 5.45,
          sign.base + 5.65 + h,
          0.5,
          w + 0.1,
          sign.heading,
          BACK,
        );
        faces.face(at(5.55), normal, w, h, 0.27, atlas.cell('gantry', sign.lines));
        break;
      }
      case 'guide':
        solid.box(sign.pos, sign.base, sign.base + 3.5, 0.14, 0.14, sign.heading, POST);
        solid.box(
          sign.pos,
          sign.base + 2.25,
          sign.base + 2.31 + h,
          0.16,
          w + 0.06,
          sign.heading,
          BACK,
        );
        faces.face(at(2.28), normal, w, h, 0.1, atlas.cell('guide', sign.lines));
        break;
      case 'speed':
        solid.box(sign.pos, sign.base, sign.base + 2.2, 0.1, 0.1, sign.heading, POST);
        faces.face(at(2.1), normal, w, h, 0.07, atlas.cell('speed', sign.lines));
        break;
      case 'street': {
        // Two blades at right angles, each readable from both sides: the first runs
        // along the east–west street, the second along the north–south one.
        solid.box(sign.pos, 0.15, 3.75, 0.1, 0.1, 0, POST);
        const blades: Array<[string, number, number]> = [
          [sign.lines[0] ?? '', Math.PI / 2, 3.05],
          [sign.lines[1] ?? '', 0, 3.4],
        ];
        for (const [name, heading, height] of blades) {
          const uv = atlas.cell('street', [name]);
          const n = facingVector(heading);
          faces.face(at(height), n, w, h, 0.03, uv);
          faces.face(at(height), n.clone().negate(), w, h, 0.03, uv);
        }
        break;
      }
    }
  }

  const texture = atlas.texture();
  // Signs glow a little at night (real ones are lit or reflect headlights), so they
  // can be read without being the brightest thing on the street.
  const material = new THREE.MeshLambertMaterial({
    map: texture,
    emissiveMap: texture,
    emissive: '#ffffff',
    emissiveIntensity: 0,
    vertexColors: true,
    alphaTest: 0.5,
  });
  const mesh = new THREE.Mesh(faces.geometry(), material);
  mesh.name = 'road-signs';
  return {
    mesh,
    setNight(night) {
      material.emissiveIntensity = 0.42 * night;
    },
    dispose() {
      texture.dispose();
      material.dispose();
      mesh.geometry.dispose();
    },
  };
}

/** Draws each different sign once and remembers where, filling the picture row by row. */
class Atlas {
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cells = new Map<string, UvRect>();
  private x = 0;
  private y = 0;
  private rowHeight = 0;

  constructor() {
    this.canvas.width = ATLAS_SIZE;
    this.canvas.height = ATLAS_SIZE;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    this.ctx = ctx;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
  }

  cell(kind: SignKind, lines: readonly string[]): UvRect {
    const key = `${kind}|${lines.join('|')}`;
    const known = this.cells.get(key);
    if (known) return known;
    const [w, h] = SHAPES[kind].px;
    if (this.x + w > ATLAS_SIZE) {
      this.x = 0;
      this.y += this.rowHeight + 2;
      this.rowHeight = 0;
    }
    // A full atlas would only happen with far more signs than any city has; reuse the
    // last cell rather than fail.
    if (this.y + h > ATLAS_SIZE) return [0, 0, 0, 0];
    this.ctx.save();
    this.ctx.translate(this.x, this.y);
    DRAW[kind](this.ctx, w, h, lines);
    this.ctx.restore();
    // Texture v runs bottom to top; canvas rows run top to bottom.
    const rect: UvRect = [
      this.x / ATLAS_SIZE,
      1 - (this.y + h) / ATLAS_SIZE,
      (this.x + w) / ATLAS_SIZE,
      1 - this.y / ATLAS_SIZE,
    ];
    this.cells.set(key, rect);
    this.x += w + 2;
    this.rowHeight = Math.max(this.rowHeight, h);
    return rect;
  }

  texture(): THREE.CanvasTexture {
    const texture = new THREE.CanvasTexture(this.canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }
}

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number, lines: readonly string[]) => void;

/** A filled panel with rounded corners and a white border line, like real road signs. */
function panel(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  color: string,
  r: number,
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, r);
  ctx.fill();
  ctx.strokeStyle = '#f4f4ee';
  ctx.lineWidth = Math.max(3, h * 0.035);
  ctx.beginPath();
  ctx.roundRect(h * 0.05, h * 0.05, w - h * 0.1, h - h * 0.1, r * 0.7);
  ctx.stroke();
}

/** Text in the given box, shrunk if it is too wide. */
function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  maxWidth: number,
  weight = 600,
): void {
  ctx.font = `${weight} ${size}px ${FONT}`;
  const wide = ctx.measureText(text).width;
  if (wide > maxWidth) ctx.font = `${weight} ${Math.floor((size * maxWidth) / wide)}px ${FONT}`;
  ctx.fillText(text, x, y);
}

const DRAW: Record<SignKind, Draw> = {
  // Green highway sign: the place name, and a yellow EXIT tab.
  gantry(ctx, w, h, lines) {
    panel(ctx, w, h, '#0c6a43', 22);
    ctx.fillStyle = '#f4f4ee';
    fitText(ctx, lines[0] ?? '', w / 2, h * 0.36, 68, w - 60);
    ctx.fillStyle = '#f2c230';
    ctx.beginPath();
    ctx.roundRect(w / 2 - 110, h * 0.6, 220, h * 0.28, 10);
    ctx.fill();
    ctx.fillStyle = '#1c1c1c';
    fitText(ctx, `${(lines[1] ?? 'Exit').toUpperCase()}  ↗`, w / 2, h * 0.745, 44, 200, 700);
  },
  // Blue direction sign: arrow and place, then the distance.
  guide(ctx, w, h, lines) {
    panel(ctx, w, h, '#1d4f9e', 16);
    ctx.fillStyle = '#f4f4ee';
    fitText(ctx, lines[0] ?? '', w / 2, h * 0.38, 54, w - 40);
    fitText(ctx, lines[1] ?? '', w / 2, h * 0.74, 36, w - 40, 400);
  },
  // Round speed limit: white disc, red ring, black number.
  speed(ctx, w, h, lines) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f4f4ee';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#c8202a';
    ctx.lineWidth = w * 0.13;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 2 - w * 0.065, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#161616';
    fitText(ctx, lines[0] ?? '', w / 2, h / 2 + 3, 58, w * 0.6, 700);
  },
  // Street-name blade.
  street(ctx, w, h, lines) {
    panel(ctx, w, h, '#0e6b4a', 8);
    ctx.fillStyle = '#f4f4ee';
    fitText(ctx, lines[0] ?? '', w / 2, h / 2 + 2, 38, w - 24);
  },
};
