import * as THREE from 'three';
import { AD_COUNT, type Billboard } from '../sim/city/billboards';
import type { Vec2 } from '../sim/geometry';
import { toWorld } from './coords';
import { FaceBuilder, facingVector, type UvRect } from './scenery/faceBuilder';
import { SolidBuilder } from './scenery/solidBuilder';

/**
 * Billboards: steel frames and posts in one mesh, and every advert face in another
 * that shows its part of one shared picture of all the adverts. However many there
 * are, they cost two draw calls. At night the faces are lit evenly from below, the
 * way real billboards are; nothing flashes or changes.
 */

export interface BillboardsView {
  group: THREE.Group;
  setNight(night: number): void;
  dispose(): void;
}

const STEEL = '#5d626c';
const DARK_STEEL = '#3b3f47';
/** The two halves of a highway board's V turn this far from its middle (radians). */
const V_ANGLE = 0.38;
const ATLAS_W = 2048;
const ATLAS_H = 2048;
const AD_W = 1024;
const AD_H = 368;
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

export function buildBillboards(billboards: readonly Billboard[]): BillboardsView {
  const group = new THREE.Group();
  group.name = 'billboards';
  const solid = new SolidBuilder();
  const faces = new FaceBuilder();
  const atlas = drawAds();

  for (const b of billboards) {
    const uv = adCell(b.ad);
    if (b.mount === 'roof') {
      addBoard(solid, faces, b.pos, b.heading, b.width, b.height, b.base, uv);
      // Two legs and a back brace down to the roof.
      const along = { x: -Math.sin(b.heading), y: Math.cos(b.heading) };
      for (const side of [-0.35, 0.35]) {
        const foot = shift(b.pos, along, side * b.width);
        solid.box(foot, b.ground, b.base + 0.2, 0.25, 0.25, b.heading, STEEL);
        const back = shift(foot, { x: Math.cos(b.heading), y: Math.sin(b.heading) }, -1.4);
        solid.beam(back, b.ground, foot, b.base + b.height * 0.5, 0.14, STEEL);
      }
    } else {
      // A V of two boards on one tall post, open toward the highway.
      const front = { x: Math.cos(b.heading), y: Math.sin(b.heading) };
      const along = { x: -front.y, y: front.x };
      solid.box(b.pos, 0, b.base + 0.3, 0.9, 0.9, b.heading, STEEL);
      solid.box(b.pos, b.base - 0.5, b.base, 2.2, b.width * 1.7, b.heading, DARK_STEEL);
      for (const side of [-1, 1]) {
        const half = b.width / 2;
        const centre = shift(
          shift(b.pos, along, side * half * Math.cos(V_ANGLE)),
          front,
          half * Math.sin(V_ANGLE),
        );
        // Each half turns away from its own side, toward the traffic it faces.
        addBoard(solid, faces, centre, b.heading - side * V_ANGLE, b.width, b.height, b.base, uv);
      }
    }
  }

  const texture = new THREE.CanvasTexture(atlas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const faceMaterial = new THREE.MeshLambertMaterial({
    map: texture,
    emissiveMap: texture,
    emissive: '#ffffff',
    emissiveIntensity: 0,
    vertexColors: true,
  });
  const faceMesh = new THREE.Mesh(faces.geometry(), faceMaterial);
  faceMesh.name = 'billboard-faces';
  faceMesh.receiveShadow = true;
  const frameMesh = solid.build(new THREE.MeshLambertMaterial({ vertexColors: true }));
  frameMesh.name = 'billboard-frames';
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  group.add(faceMesh, frameMesh);

  return {
    group,
    setNight(night) {
      // Floodlit: easy to read, never the brightest thing in view.
      faceMaterial.emissiveIntensity = 0.6 * night;
    },
    dispose() {
      texture.dispose();
      faceMaterial.dispose();
      faceMesh.geometry.dispose();
      frameMesh.geometry.dispose();
      (frameMesh.material as THREE.Material).dispose();
    },
  };
}

/** One board: the advert face, a frame round it, a walkway and lamps along the bottom. */
function addBoard(
  solid: SolidBuilder,
  faces: FaceBuilder,
  centre: Vec2,
  heading: number,
  width: number,
  height: number,
  base: number,
  uv: UvRect,
): void {
  const [x, , z] = toWorld(centre);
  const normal = facingVector(heading);
  const front = { x: Math.cos(heading), y: Math.sin(heading) };
  // The panel's thickness, and a frame slightly bigger than the face.
  solid.box(
    shift(centre, front, -0.2),
    base - 0.15,
    base + height + 0.15,
    0.35,
    width + 0.3,
    heading,
    DARK_STEEL,
  );
  faces.face(new THREE.Vector3(x, base, z), normal, width, height, 0.02, uv);
  // A walkway along the bottom edge, where the lamps that light the board stand.
  solid.box(shift(centre, front, 0.6), base - 0.35, base - 0.25, 1, width, heading, STEEL);
}

function shift(p: Vec2, dir: Vec2, by: number): Vec2 {
  return { x: p.x + dir.x * by, y: p.y + dir.y * by };
}

/** Where advert `ad` sits in the shared picture. */
function adCell(ad: number): UvRect {
  const i = ((ad % AD_COUNT) + AD_COUNT) % AD_COUNT;
  const col = i % 2;
  const row = Math.floor(i / 2);
  const x0 = col * AD_W;
  const y0 = row * AD_H;
  // Texture v runs bottom to top; canvas rows run top to bottom.
  return [x0 / ATLAS_W, 1 - (y0 + AD_H) / ATLAS_H, (x0 + AD_W) / ATLAS_W, 1 - y0 / ATLAS_H];
}

type Paint = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

/** Made-up brands only: nothing here is a real company. */
const ADS: Paint[] = [
  // A late-night coffee shop.
  (ctx, w, h) => {
    gradient(ctx, w, h, '#3b2416', '#7a4a26');
    circle(ctx, h * 0.5, h * 0.5, h * 0.32, '#f3e2c4');
    circle(ctx, h * 0.5, h * 0.5, h * 0.2, '#7a4a26');
    text(ctx, 'NIGHT OWL COFFEE', h * 1.0, h * 0.42, 74, '#f3e2c4', 800, 'left', w - h * 1.1);
    text(
      ctx,
      'Brewed for late study sessions',
      h * 1.0,
      h * 0.68,
      40,
      '#e9b872',
      500,
      'left',
      w - h * 1.1,
    );
  },
  // The stadium's home team.
  (ctx, w, h) => {
    gradient(ctx, w, h, '#0b2a5b', '#1366b3');
    waves(ctx, w, h, '#2fb4e8');
    text(ctx, 'MARINERS', w / 2, h * 0.36, 120, '#ffffff', 900, 'center', w - 80);
    text(
      ctx,
      'HOME GAME SATURDAY · BAY STADIUM',
      w / 2,
      h * 0.7,
      40,
      '#ffd34d',
      700,
      'center',
      w - 80,
    );
  },
  // A phone.
  (ctx, w, h) => {
    gradient(ctx, w, h, '#0d0d14', '#26263a');
    ctx.fillStyle = '#9b8cff';
    ctx.beginPath();
    ctx.roundRect(w * 0.72, h * 0.1, h * 0.42, h * 0.8, 28);
    ctx.fill();
    ctx.fillStyle = '#0d0d14';
    ctx.beginPath();
    ctx.roundRect(w * 0.72 + 12, h * 0.1 + 12, h * 0.42 - 24, h * 0.8 - 24, 20);
    ctx.fill();
    circle(ctx, w * 0.72 + h * 0.21, h * 0.5, h * 0.12, '#9b8cff');
    text(ctx, 'LUMA 9', w * 0.08, h * 0.42, 110, '#ffffff', 800, 'left', w * 0.6);
    text(ctx, 'See the city at night', w * 0.08, h * 0.72, 44, '#bdb4ff', 500, 'left', w * 0.6);
  },
  // A bank.
  (ctx, w, h) => {
    gradient(ctx, w, h, '#0f4c3a', '#1f7a5c');
    text(ctx, 'HARBOR SAVINGS', w / 2, h * 0.38, 92, '#f7f3e3', 800, 'center', w - 80);
    text(
      ctx,
      'Your future, one step at a time',
      w / 2,
      h * 0.7,
      42,
      '#cfe9c8',
      500,
      'center',
      w - 80,
    );
  },
  // A radio station.
  (ctx, w, h) => {
    gradient(ctx, w, h, '#ff6a88', '#ff99ac');
    for (let k = 0; k < 4; k++) {
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(h * 0.45, h * 0.55, h * (0.12 + k * 0.1), -0.9, 0.9);
      ctx.stroke();
    }
    text(ctx, 'CHILL FM 98.4', h * 1.0, h * 0.42, 96, '#ffffff', 900, 'left', w - h * 1.1);
    text(
      ctx,
      'Lo-fi beats all night long',
      h * 1.0,
      h * 0.7,
      42,
      '#5a1830',
      600,
      'left',
      w - h * 1.1,
    );
  },
  // A bookshop.
  (ctx, w, h) => {
    gradient(ctx, w, h, '#f4ead5', '#e6d5b0');
    for (let k = 0; k < 5; k++) {
      ctx.fillStyle = ['#a63d40', '#e9b872', '#6a8d73', '#2f4858', '#90a959'][k] ?? '#000';
      ctx.fillRect(w * 0.06 + k * 34, h * (0.25 + (k % 2) * 0.05), 26, h * (0.55 - (k % 2) * 0.05));
    }
    text(ctx, 'PAGE & PINE BOOKS', w * 0.3, h * 0.42, 76, '#2f4858', 800, 'left', w * 0.66);
    text(ctx, 'Open till midnight', w * 0.3, h * 0.7, 44, '#a63d40', 600, 'left', w * 0.66);
  },
  // A sushi bar.
  (ctx, w, h) => {
    gradient(ctx, w, h, '#151515', '#2b2b2b');
    circle(ctx, w * 0.85, h * 0.5, h * 0.3, '#e94f37');
    circle(ctx, w * 0.85, h * 0.5, h * 0.17, '#f6f7eb');
    circle(ctx, w * 0.85, h * 0.5, h * 0.08, '#ff9f1c');
    text(ctx, 'SKYLINE SUSHI', w * 0.07, h * 0.42, 100, '#f6f7eb', 800, 'left', w * 0.66);
    text(ctx, 'Fresh rolls · open late', w * 0.07, h * 0.7, 44, '#ff9f1c', 600, 'left', w * 0.66);
  },
  // City transit.
  (ctx, w, h) => {
    gradient(ctx, w, h, '#e7f4f6', '#c9e7ec');
    ctx.fillStyle = '#18a558';
    ctx.fillRect(0, h * 0.82, w, h * 0.18);
    text(ctx, 'GREENLINE', w / 2, h * 0.36, 110, '#18a558', 900, 'center', w - 80);
    text(
      ctx,
      'Ride the bay · every 6 minutes',
      w / 2,
      h * 0.64,
      44,
      '#22313f',
      600,
      'center',
      w - 80,
    );
  },
];

/** Paints every advert once into a canvas, two per row. */
function drawAds(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  ctx.textBaseline = 'middle';
  ADS.forEach((paint, i) => {
    ctx.save();
    ctx.translate((i % 2) * AD_W, Math.floor(i / 2) * AD_H);
    ctx.beginPath();
    ctx.rect(0, 0, AD_W, AD_H);
    ctx.clip();
    paint(ctx, AD_W, AD_H);
    ctx.restore();
  });
  return canvas;
}

function gradient(ctx: CanvasRenderingContext2D, w: number, h: number, a: string, b: string): void {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function circle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function waves(ctx: CanvasRenderingContext2D, w: number, h: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 8;
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    for (let x = 0; x <= w; x += 16) {
      const y = h * (0.86 + k * 0.05) + Math.sin(x / 50 + k) * 6;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

/** Text shrunk to fit `maxWidth`. */
function text(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  size: number,
  color: string,
  weight: number,
  align: CanvasTextAlign,
  maxWidth: number,
): void {
  ctx.font = `${weight} ${size}px ${FONT}`;
  const wide = ctx.measureText(value).width;
  if (wide > maxWidth) ctx.font = `${weight} ${Math.floor((size * maxWidth) / wide)}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(value, x, y);
}
