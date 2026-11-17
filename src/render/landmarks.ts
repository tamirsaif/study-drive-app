import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Landmark } from '../sim/city/landmarks';
import { BUILDING_STYLE, createBuildingMaterial } from './buildingMaterial';
import { toWorld } from './coords';
import { buildFountainWater } from './fountainWater';

/**
 * The landmarks placed in the map editor, built from simple shapes. All the still
 * parts are merged into one mesh per material, so ten landmarks cost about as many
 * draw calls as one. Only Ferris wheels are separate, because they turn.
 *
 * At night each landmark gets a band of neon. It breathes slowly (a 7 s cycle that
 * dims by at most a fifth) and never flashes, per the feel rules.
 */

export interface LandmarksView {
  group: THREE.Group;
  /** 0 (day) to 1 (night). */
  setNight(night: number): void;
  /** Slow animation: wheels turning, neon breathing. `time` in seconds. */
  update(time: number): void;
  dispose(): void;
}

/** One full turn of a Ferris wheel takes this long (s): calm, like the real thing. */
const WHEEL_TURN_SECONDS = 240;
const BREATH_SECONDS = 7;
const BREATH_DEPTH = 0.2;

type Part =
  | 'concrete'
  | 'dark'
  | 'field'
  | 'water'
  | 'neonPink'
  | 'neonCyan'
  | 'tower'
  | 'decal'
  | 'floodlight';

export function buildLandmarks(
  landmarks: readonly Landmark[],
  groundHeight: number,
): LandmarksView {
  const group = new THREE.Group();
  group.name = 'landmarks';
  const tower = createBuildingMaterial(groundHeight, BUILDING_STYLE.downtown);
  tower.material.color.set('#8a97b0');
  const decals = stadiumDecals();
  const neon = (color: string) =>
    new THREE.MeshLambertMaterial({ color: '#202028', emissive: color, emissiveIntensity: 0 });
  const materials: Record<Part, THREE.Material> = {
    // Double-sided: the stadium's open walls and bowl are seen from inside too.
    concrete: new THREE.MeshLambertMaterial({ color: '#bdb8ae', side: THREE.DoubleSide }),
    dark: new THREE.MeshLambertMaterial({ color: '#4c515b', side: THREE.DoubleSide }),
    field: new THREE.MeshLambertMaterial({ color: '#5f9a4f' }),
    // Water is shiny so it picks up the sky and the lights around it.
    water: new THREE.MeshPhongMaterial({ color: '#2d5677', specular: '#9fb8cc', shininess: 90 }),
    neonPink: neon('#ff4fc8'),
    neonCyan: neon('#47e0ff'),
    tower: tower.material,
    // The stadium's name, team signs and banners, all in one picture.
    decal: new THREE.MeshLambertMaterial({
      map: decals,
      emissiveMap: decals,
      emissive: '#ffffff',
      emissiveIntensity: 0,
    }),
    // Floodlight heads: steady and bright at night, never flickering.
    floodlight: new THREE.MeshLambertMaterial({
      color: '#d8d8d0',
      emissive: '#fff4dc',
      emissiveIntensity: 0,
    }),
  };
  const neonMaterials = [materials.neonPink, materials.neonCyan] as THREE.MeshLambertMaterial[];

  const parts = new Map<Part, THREE.BufferGeometry[]>();
  const add = (part: Part, geometry: THREE.BufferGeometry): void => {
    const list = parts.get(part) ?? [];
    list.push(geometry);
    parts.set(part, list);
  };
  const wheels: THREE.Group[] = [];
  const fountains: Array<{ radius: number; place: THREE.Matrix4 }> = [];

  for (const l of landmarks) {
    const [x, , z] = toWorld(l.center);
    // Everything below is built at the origin facing x, then moved into place.
    const place = new THREE.Matrix4()
      .makeRotationY(l.heading)
      .premultiply(new THREE.Matrix4().makeTranslation(x, groundHeight, z));
    const put = (part: Part, geometry: THREE.BufferGeometry): void => {
      add(part, geometry.applyMatrix4(place));
    };
    switch (l.kind) {
      case 'plaza':
        plaza(l, put);
        fountains.push({ radius: l.size.x / 2, place });
        break;
      case 'tower':
        landmarkTower(l, put);
        break;
      case 'stadium':
        stadium(l, put);
        break;
      case 'pond':
        put('water', ellipse(l.size.x / 2, l.size.y / 2, 0.06, 0.03));
        break;
      case 'wheel': {
        const wheel = ferrisWheel(l, put, materials);
        wheel.group.position.set(x, groundHeight, z);
        wheel.group.rotation.y = l.heading;
        group.add(wheel.group);
        wheels.push(wheel.rotor);
        break;
      }
    }
  }

  for (const [part, list] of parts) {
    const mesh = new THREE.Mesh(mergeGeometries(list), materials[part]);
    mesh.castShadow = part !== 'water' && part !== 'field';
    mesh.receiveShadow = true;
    group.add(mesh);
    for (const g of list) g.dispose();
  }

  // The fountains' running water: one see-through mesh for all of them.
  const water = fountains.length > 0 ? buildFountainWater(fountains) : null;
  if (water) group.add(water.mesh);

  let night = 0;
  return {
    group,
    setNight(value) {
      night = value;
      tower.setNight(value);
      water?.setNight(value);
      (materials.decal as THREE.MeshLambertMaterial).emissiveIntensity = 0.55 * value;
      (materials.floodlight as THREE.MeshLambertMaterial).emissiveIntensity = 1.4 * value;
    },
    update(time) {
      water?.update(time);
      const breath =
        1 - BREATH_DEPTH * (0.5 + 0.5 * Math.sin((time * 2 * Math.PI) / BREATH_SECONDS));
      for (const m of neonMaterials) m.emissiveIntensity = night * 1.6 * breath;
      const angle = (time * 2 * Math.PI) / WHEEL_TURN_SECONDS;
      for (const rotor of wheels) rotor.rotation.z = -angle;
    },
    dispose() {
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
      for (const m of Object.values(materials)) m.dispose();
      decals.dispose();
      water?.dispose();
    },
  };
}

type Put = (part: Part, geometry: THREE.BufferGeometry) => void;

/** A box sitting on the ground (y = bottom), centred on x/z. */
function box(w: number, h: number, d: number, x = 0, y = 0, z = 0): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
}

/** A flat-topped ellipse (a squashed cylinder) from y to y + h. */
function ellipse(rx: number, rz: number, h: number, y = 0, open = false): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 1, h, 48, 1, open);
  return g.scale(rx, 1, rz).translate(0, y + h / 2, 0);
}

/** A flat ring lying on the ground, for neon trims. */
function ring(rx: number, rz: number, tube: number, y: number): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(rx, tube, 6, 64).rotateX(Math.PI / 2);
  // Stretch the circle into an ellipse; the tube stays (almost) the same thickness.
  return g.scale(1, 1, rz / rx).translate(0, y, 0);
}

/** A round fountain: a stone basin with water, a column, and a cyan rim at night. */
function plaza(l: Landmark, put: Put): void {
  const r = l.size.x / 2;
  // A low basin floor, the pool's surface just below a rounded stone lip (so the
  // water shows), a central bowl and a column (see fountainWater.ts for the water).
  put('concrete', ellipse(r, r, 0.3));
  put('water', ellipse(r * 0.93, r * 0.93, 0.2, 0.3));
  put('concrete', ring(r * 0.96, r * 0.96, 0.3, 0.5));
  put('concrete', ellipse(r * 0.25, r * 0.25, 1.4, 0.5));
  put('concrete', ellipse(r * 0.12, r * 0.12, 1.6, 1.9));
  put('neonCyan', ring(r * 0.96, r * 0.96, 0.08, 0.81));
  // Four low benches round the basin.
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    const b = box(3, 0.45, 0.7).rotateY(-a + Math.PI / 2);
    put('dark', b.translate(Math.cos(a) * (r + 4), 0, Math.sin(a) * (r + 4)));
  }
}

/** A tall tower with a setback, a glowing crown and a spire. */
function landmarkTower(l: Landmark, put: Put): void {
  const w = l.size.x;
  const lower = l.height * 0.7;
  const upper = l.height - lower;
  put('tower', box(w, lower, w));
  put('tower', box(w * 0.72, upper, w * 0.72, 0, lower));
  put('dark', box(w * 1.02, 1.2, w * 1.02, 0, lower - 1.2));
  // The crown: a neon band just below the roof.
  put('neonPink', box(w * 0.74, 1.4, w * 0.74, 0, l.height - 4));
  put('dark', box(w * 0.5, 3, w * 0.5, 0, l.height));
  const spire = new THREE.CylinderGeometry(0.25, 0.9, 26, 8).translate(0, l.height + 3 + 13, 0);
  put('dark', spire);
}

/**
 * An oval stadium: a stepped outer wall with ribs, four entrance gates, the stadium's
 * name and its (made-up) home team over the main gates, team banners round the
 * upper wall, floodlight towers, a pitch inside, and neon rims on top.
 */
function stadium(l: Landmark, put: Put): void {
  const rx = l.size.x / 2;
  const rz = l.size.y / 2;
  const h = l.height;
  // Outer wall in two steps, so it doesn't read as a single drum.
  put('concrete', ellipse(rx, rz, h * 0.6, 0, true));
  put('concrete', ellipse(rx * 0.96, rz * 0.94, h * 0.4, h * 0.6, true));
  // Seating: a sloped bowl from the edge of the pitch up to the rim.
  const bowl = new THREE.CylinderGeometry(1, 0.68, h * 0.9, 48, 1, true);
  put('dark', bowl.scale(rx * 0.95, 1, rz * 0.93).translate(0, h * 0.55, 0));
  put('field', ellipse(rx * 0.62, rz * 0.5, 0.2, 0.1));
  put('neonCyan', ring(rx * 0.96, rz * 0.94, 0.25, h));
  put('neonPink', ring(rx, rz, 0.2, h * 0.6));

  // Ribs up the lower wall, so it reads as a built facade rather than a smooth drum.
  const RIBS = 44;
  for (let k = 0; k < RIBS; k++) {
    const a = (k / RIBS) * Math.PI * 2;
    put('dark', onWall(rx + 0.25, rz + 0.25, a, box(0.7, h * 0.6, 0.5)));
  }
  // Gates at both ends of both axes; the long sides' gates are the main ones.
  for (const a of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
    const main = Math.abs(Math.sin(a)) > 0.5;
    const w = main ? 18 : 10;
    put('dark', onWall(rx + 0.6, rz + 0.6, a, box(w, 6, 2.4)));
    // A canopy over the doors.
    put('concrete', onWall(rx + 2.2, rz + 2.2, a, box(w + 4, 0.5, 4, 0, 6.2)));
    if (main) {
      // The team over the doors, the stadium's name big on the upper wall.
      put('decal', onWall(rx + 0.65, rz + 0.65, a, decal(w + 2, (w + 2) / 4, 'team', 7.2)));
      const nameWidth = w + 12;
      put(
        'decal',
        onWall(
          rx * 0.96 + 0.35,
          rz * 0.94 + 0.35,
          a,
          decal(nameWidth, nameWidth / 4, 'name', h * 0.6 + 1.2),
        ),
      );
    }
  }
  // Banners hanging on the upper wall, between the gates, in alternating colours.
  const BANNERS = 20;
  for (let k = 0; k < BANNERS; k++) {
    const a = ((k + 0.5) / BANNERS) * Math.PI * 2;
    // Leave the main gates' signs clear.
    if (Math.abs(Math.cos(a)) < 0.25) continue;
    const kind = (['bannerA', 'bannerB', 'bannerC'] as const)[k % 3] ?? 'bannerA';
    put('decal', onWall(rx * 0.96 + 0.3, rz * 0.94 + 0.3, a, decal(4.2, 8.4, kind, h * 0.6 + 0.6)));
  }
  // Four floodlight towers, leaning in over the stands from just outside the corners.
  for (const a of [0.6, Math.PI - 0.6, Math.PI + 0.6, -0.6]) {
    const x = Math.cos(a) * (rx + 4);
    const z = Math.sin(a) * (rz + 4);
    const tall = h + 22;
    put('concrete', new THREE.CylinderGeometry(0.5, 0.9, tall, 8).translate(x, tall / 2, z));
    const head = box(8, 4, 1, 0, -2).translate(0, 0, 0.6);
    head.rotateX(-0.35);
    head.rotateY(Math.atan2(-x, -z));
    put('floodlight', head.translate(x, tall + 2, z));
  }
}

/** Moves a shape built at the origin (facing +z) onto the oval wall at angle a. */
function onWall(rx: number, rz: number, a: number, g: THREE.BufferGeometry): THREE.BufferGeometry {
  // The outward direction is the oval's normal, not the line from the centre.
  const nx = Math.cos(a) / rx;
  const nz = Math.sin(a) / rz;
  g.rotateY(Math.atan2(nx, nz));
  return g.translate(Math.cos(a) * rx, 0, Math.sin(a) * rz);
}

type DecalKind = 'name' | 'team' | 'bannerA' | 'bannerB' | 'bannerC';

/** Where each picture sits in the decal texture: left, top, width, height (pixels). */
const DECAL_CELLS: Record<DecalKind, [number, number, number, number]> = {
  name: [0, 0, 1024, 256],
  team: [0, 256, 1024, 256],
  bannerA: [0, 512, 256, 512],
  bannerB: [256, 512, 256, 512],
  bannerC: [512, 512, 256, 512],
};

/** A flat picture facing +z, `w` by `hgt`, its bottom edge at height y. */
function decal(w: number, hgt: number, kind: DecalKind, y: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, hgt).translate(0, y + hgt / 2, 0);
  const [cx, cy, cw, ch] = DECAL_CELLS[kind];
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    // Plane UVs run 0–1; squeeze them into this picture's cell (canvas y runs down).
    uv.setXY(i, (cx + uv.getX(i) * cw) / 1024, 1 - (cy + (1 - uv.getY(i)) * ch) / 1024);
  }
  return g;
}

/** The stadium's name, the home team's sign and its banners, drawn once. */
function stadiumDecals(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  const font = (weight: number, size: number): string =>
    `${weight} ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const NAVY = '#0b2a5b';
  const GOLD = '#ffc93c';
  const SEA = '#2fb4e8';

  // Name: big white letters on a dark band.
  ctx.fillStyle = '#1b1e25';
  ctx.fillRect(0, 0, 1024, 256);
  ctx.fillStyle = '#f4f4f0';
  ctx.font = font(900, 150);
  ctx.fillText('BAY STADIUM', 512, 132, 980);

  // Team sign: the logo and "HOME OF THE MARINERS".
  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 256, 1024, 256);
  waveLogo(ctx, 128, 384, 90, SEA, GOLD);
  ctx.fillStyle = GOLD;
  ctx.font = font(700, 46);
  ctx.fillText('HOME OF THE', 600, 330, 760);
  ctx.fillStyle = '#ffffff';
  ctx.font = font(900, 110);
  ctx.fillText('MARINERS', 600, 420, 760);

  // Banners: navy with the logo, gold with "GO!", sea blue with the number 1.
  const banner = (x: number, bg: string, draw: () => void): void => {
    ctx.fillStyle = bg;
    ctx.fillRect(x, 512, 256, 512);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(x + 14, 530, 228, 8);
    ctx.fillRect(x + 14, 998, 228, 8);
    draw();
  };
  banner(0, NAVY, () => {
    waveLogo(ctx, 128, 700, 80, SEA, GOLD);
    ctx.fillStyle = '#ffffff';
    ctx.font = font(800, 40);
    ctx.fillText('MARINERS', 128, 880, 220);
  });
  banner(256, GOLD, () => {
    ctx.fillStyle = NAVY;
    ctx.font = font(900, 130);
    ctx.fillText('GO!', 384, 700, 220);
    ctx.font = font(800, 40);
    ctx.fillText('MARINERS', 384, 880, 220);
  });
  banner(512, SEA, () => {
    ctx.fillStyle = '#ffffff';
    ctx.font = font(900, 260);
    ctx.fillText('1', 640, 720, 220);
    ctx.font = font(700, 34);
    ctx.fillText('BAY CITY FC', 640, 900, 220);
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** The made-up team's badge: a circle with three waves. */
function waveLogo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  sea: string,
  gold: string,
): void {
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = sea;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.84, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = r * 0.1;
  for (let k = -1; k <= 1; k++) {
    ctx.beginPath();
    for (let t = -0.7; t <= 0.7; t += 0.05) {
      const px = x + t * r;
      const py = y + k * r * 0.3 + Math.sin(t * 7) * r * 0.08;
      if (t === -0.7) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
}

/** A Ferris wheel on two A-frame legs. The rim and cabins turn; the legs don't. */
function ferrisWheel(
  l: Landmark,
  put: Put,
  materials: Record<Part, THREE.Material>,
): { group: THREE.Group; rotor: THREE.Group } {
  const radius = l.size.x / 2;
  const hubHeight = radius + 4;
  const group = new THREE.Group();
  const rotor = new THREE.Group();
  rotor.position.y = hubHeight;
  group.add(rotor);

  // Legs: four struts from the ground out to the hub, two on each side of the wheel.
  // They're still, so they go in the merged meshes like the other landmarks.
  const legLength = Math.hypot(radius * 0.55, hubHeight);
  const lean = Math.atan2(radius * 0.55, hubHeight);
  for (const side of [-1, 1]) {
    for (const spread of [-1, 1]) {
      const leg = new THREE.BoxGeometry(0.8, legLength, 0.8)
        .translate(0, legLength / 2, 0)
        .rotateZ(spread * lean)
        .translate(spread * radius * 0.55, 0, side * 2.2);
      put('dark', leg);
    }
  }

  const rotorParts: THREE.BufferGeometry[] = [];
  const cabins: THREE.BufferGeometry[] = [];
  const spokes = 16;
  for (let k = 0; k < spokes; k++) {
    const a = (k / spokes) * Math.PI * 2;
    const spoke = new THREE.BoxGeometry(0.3, radius, 0.3).translate(0, radius / 2, 0).rotateZ(a);
    rotorParts.push(spoke.clone().translate(0, 0, 1.6), spoke.translate(0, 0, -1.6));
    cabins.push(
      new THREE.BoxGeometry(2, 2.2, 2.4).translate(
        -Math.sin(a) * radius,
        Math.cos(a) * radius - 1.6,
        0,
      ),
    );
  }
  rotorParts.push(new THREE.CylinderGeometry(1.2, 1.2, 5, 12).rotateX(Math.PI / 2));
  const frame = new THREE.Mesh(mergeGeometries(rotorParts), materials.dark);
  const cabinMesh = new THREE.Mesh(mergeGeometries(cabins), materials.concrete);
  const rims = [1.6, -1.6].map((zz) =>
    new THREE.TorusGeometry(radius, 0.3, 6, 72).translate(0, 0, zz),
  );
  const rim = new THREE.Mesh(mergeGeometries(rims), materials.neonPink);
  for (const g of [...rotorParts, ...cabins, ...rims]) g.dispose();
  for (const mesh of [frame, cabinMesh, rim]) {
    mesh.castShadow = true;
    rotor.add(mesh);
  }
  return { group, rotor };
}
