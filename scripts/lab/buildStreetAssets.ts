/**
 * Builds the street lab's download: `npm run lab:build` (after `npm run lab:fetch`).
 *
 * 1. Shapes the buildings, street furniture and cars in code (src/lab/street/shapes.ts)
 *    and saves them as two real glTF files (.glb), the standard 3D format. The lab
 *    loads them exactly as it would load a model made in Blender or bought in a kit.
 * 2. Compresses them with gltf-transform: Meshopt for the geometry (much smaller,
 *    decoded very fast in the browser) and WebP for the textures.
 *    KTX2 (textures that stay compressed on the GPU) needs the separate `toktx` tool;
 *    when it's installed, swap textureCompress below for `toktx({ mode: 'etc1s' })`.
 * 3. Converts the road and sidewalk textures to WebP, and copies the night sky and
 *    the KTX2 decoder next to them.
 */
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Document, NodeIO, type Material, type Texture } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRMaterialsEmissiveStrength } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { BUILDINGS, LAMP_HEAD, MATERIALS as M } from '../../src/lab/street/models.ts';
import { Shapes } from '../../src/lab/street/shapes.ts';

const SRC = 'assets-src/lab-street';
const OUT = 'public/lab/street';

// --- Buildings ------------------------------------------------------------------

/** Storefront at street level: lit glass between two dark pillars, under a canopy. */
function storefront(s: Shapes, halfW: number, depth: number, height: number): void {
  s.box(M.shopGlass, [-halfW + 0.6, 0, -depth + 0.6], [halfW - 0.6, height, -0.6]);
  for (const x of [-halfW, halfW - 0.6]) s.box(M.metal, [x, 0, -depth], [x + 0.6, height, 0]);
  s.box(M.metal, [-halfW, height - 0.5, -0.6], [halfW, height, 0]);
  s.box(M.metal, [-halfW + 1, height - 0.8, 0], [halfW - 1, height - 0.55, 1.6]);
}

/** Thin ledges sticking out round a block every `every` meters: they catch the light. */
function ledges(
  s: Shapes,
  halfW: number,
  z0: number,
  z1: number,
  y0: number,
  y1: number,
  every: number,
): void {
  for (let y = y0 + every; y < y1 - 1; y += every) {
    s.box(M.metal, [-halfW - 0.15, y, z0 - 0.15], [halfW + 0.15, y + 0.3, z1 + 0.15]);
  }
}

/** Boxes on the roof (lift rooms, vents) and a mast, so the skyline isn't flat. */
function roofClutter(s: Shapes, top: number, halfW: number, depth: number, mast: number): void {
  s.box(M.metal, [-halfW * 0.4, top, -depth * 0.7], [halfW * 0.2, top + 3.5, -depth * 0.3]);
  s.box(M.metal, [halfW * 0.35, top, -depth * 0.55], [halfW * 0.7, top + 1.6, -depth * 0.35]);
  if (mast > 0) s.cylinder(M.metal, [-halfW * 0.1, top + 3.5, -depth * 0.5], 0.18, mast, 'y', 6);
}

function slab(): Shapes {
  const s = new Shapes();
  const { width, depth, height } = spec('slab');
  const w = width / 2;
  storefront(s, w, depth, 5);
  s.box(M.facade, [-w, 5, -depth], [w, height, 0]);
  ledges(s, w, -depth, 0, 5, height, 12.8);
  s.box(M.metal, [-w, height, -depth], [w, height + 0.9, 0]);
  roofClutter(s, height + 0.9, w, depth, 7);
  return s;
}

function stepped(): Shapes {
  const s = new Shapes();
  const { width, depth, height } = spec('stepped');
  const w = width / 2;
  storefront(s, w, depth, 5);
  const tiers: [number, number, number, number][] = [
    // half width, inset from front and back, top
    [w, 0, 0, height * 0.5],
    [w - 3, 3, 3, height * 0.8],
    [w - 6, 6, 6, height],
  ];
  let bottom = 5;
  for (const [hw, inset, back, top] of tiers) {
    s.box(M.facade, [-hw, bottom, -depth + back], [hw, top, -inset]);
    s.box(M.metal, [-hw - 0.2, top, -depth + back - 0.2], [hw + 0.2, top + 0.5, -inset + 0.2]);
    // Vertical fins on the front corners of each tier.
    for (const x of [-hw - 0.3, hw - 0.2])
      s.box(M.metal, [x, bottom, -inset - 0.4], [x + 0.5, top, -inset + 0.3]);
    bottom = top + 0.5;
  }
  s.box(M.metal, [-4, height + 0.5, -depth / 2 - 4], [4, height + 4.5, -depth / 2 + 4]);
  s.cylinder(M.metal, [0, height + 4.5, -depth / 2], 0.25, 14, 'y', 6);
  return s;
}

function midrise(): Shapes {
  const s = new Shapes();
  const { width, depth, height } = spec('midrise');
  const w = width / 2;
  storefront(s, w, depth, 4.5);
  s.box(M.facade, [-w, 4.5, -depth], [w, height, 0]);
  ledges(s, w, -depth, 0, 4.5, height, 3.2);
  // A column of small balconies down the front.
  for (let y = 4.5 + 3.2; y < height - 2; y += 3.2) {
    for (const x of [-w * 0.55, w * 0.25]) {
      s.box(M.metal, [x, y, 0], [x + 3, y + 0.15, 1.1]);
      s.box(M.metal, [x, y + 0.15, 1.05], [x + 3, y + 1.0, 1.1]);
    }
  }
  s.box(M.metal, [-w, height, -depth], [w, height + 1, 0]);
  // Water tank on legs.
  for (const [x, z] of [
    [-1.5, -6],
    [1.5, -6],
    [-1.5, -9],
    [1.5, -9],
  ] as const) {
    s.box(M.metal, [x - 0.15, height + 1, z - 0.15], [x + 0.15, height + 3, z + 0.15]);
  }
  s.cylinder(M.metal, [0, height + 3, -7.5], 2.2, 3.2, 'y', 10);
  roofClutter(s, height + 1, w, depth, 0);
  return s;
}

function curtain(): Shapes {
  const s = new Shapes();
  const { width, depth, height } = spec('curtain');
  const w = width / 2;
  storefront(s, w, depth, 6);
  s.box(M.curtain, [-w, 6, -depth], [w, height, 0]);
  // Slim vertical fins (mullions) on the front and sides catch reflections.
  for (let x = -w; x <= w + 0.01; x += width / 8)
    s.box(M.metal, [x - 0.08, 6, -0.05], [x + 0.08, height, 0.4]);
  for (let z = -depth; z <= 0.01; z += depth / 8) {
    for (const x of [-w - 0.4, w + 0.05])
      s.box(M.metal, [x, 6, z - 0.08], [x + 0.35, height, z + 0.08]);
  }
  // An open crown frame on top.
  const top = height;
  for (const [x0, x1, z0, z1] of [
    [-w, w, -0.6, 0],
    [-w, w, -depth, -depth + 0.6],
    [-w, -w + 0.6, -depth, 0],
    [w - 0.6, w, -depth, 0],
  ] as const) {
    s.box(M.metal, [x0, top, z0], [x1, top + 6, z1]);
  }
  s.box(M.metal, [-w, top, -depth], [w, top + 0.4, 0]);
  return s;
}

function shops(): Shapes {
  const s = new Shapes();
  const { width, depth, height } = spec('shops');
  const w = width / 2;
  storefront(s, w, depth, 4.2);
  s.box(M.facade, [-w, 4.2, -depth], [w, height, 0]);
  s.box(M.metal, [-w, height, -depth], [w, height + 0.8, 0]);
  for (const x of [-w * 0.6, 0, w * 0.5])
    s.box(M.metal, [x, height + 0.8, -8], [x + 1.4, height + 1.9, -6.6]);
  return s;
}

const spec = (name: string) => {
  const found = BUILDINGS.find((b) => b.name === name);
  if (!found) throw new Error(`No building spec named ${name}`);
  return found;
};

// --- Street furniture and cars -----------------------------------------------------

function lamp(): Shapes {
  const s = new Shapes();
  s.cylinder(M.metal, [0, 0, 0], 0.28, 0.7, 'y', 8);
  s.cylinder(M.metal, [0, 0.7, 0], 0.11, LAMP_HEAD.y + 0.2, 'y', 8);
  s.box(M.metal, [-0.07, LAMP_HEAD.y + 0.2, -0.1], [0.07, LAMP_HEAD.y + 0.35, LAMP_HEAD.z + 0.5]);
  s.box(
    M.metal,
    [-0.32, LAMP_HEAD.y + 0.05, LAMP_HEAD.z - 0.55],
    [0.32, LAMP_HEAD.y + 0.25, LAMP_HEAD.z + 0.55],
  );
  // The glowing panel under the head.
  s.box(
    M.lampGlow,
    [-0.26, LAMP_HEAD.y, LAMP_HEAD.z - 0.48],
    [0.26, LAMP_HEAD.y + 0.05, LAMP_HEAD.z + 0.48],
    true,
  );
  return s;
}

function bench(): Shapes {
  const s = new Shapes();
  s.box(M.metal, [-0.9, 0.42, -0.22], [0.9, 0.48, 0.22]);
  s.box(M.metal, [-0.9, 0.55, -0.26], [0.9, 0.9, -0.2]);
  for (const x of [-0.75, 0.7]) s.box(M.metal, [x, 0, -0.22], [x + 0.05, 0.42, 0.22]);
  return s;
}

function acUnit(): Shapes {
  const s = new Shapes();
  s.box(M.metal, [-0.45, 0, -0.3], [0.45, 0.62, 0.3], true);
  s.box(M.concrete, [-0.35, 0.1, 0.3], [0.35, 0.52, 0.32]);
  return s;
}

function barrier(): Shapes {
  const s = new Shapes();
  s.box(M.concrete, [-1, 0, -0.38], [1, 0.25, 0.38]);
  s.box(M.concrete, [-1, 0.25, -0.18], [1, 0.82, 0.18]);
  return s;
}

function bollard(): Shapes {
  const s = new Shapes();
  s.cylinder(M.metal, [0, 0, 0], 0.1, 0.9, 'y', 8);
  return s;
}

/** A low-poly car: body, glass cabin, wheels, and glowing front and rear lights. */
function car(
  length: number,
  width: number,
  bodyHeight: number,
  roofHeight: number,
  cabinFront: number,
  cabinBack: number,
): Shapes {
  const s = new Shapes();
  const l = length / 2;
  const w = width / 2;
  s.box(M.carPaint, [-w, 0.32, -l], [w, bodyHeight, l], true);
  s.box(
    M.carGlass,
    [-w + 0.08, bodyHeight, -l + cabinBack],
    [w - 0.08, roofHeight - 0.06, l - cabinFront],
  );
  s.box(
    M.carPaint,
    [-w + 0.1, roofHeight - 0.06, -l + cabinBack + 0.15],
    [w - 0.1, roofHeight, l - cabinFront - 0.15],
  );
  for (const z of [-l + 0.8, l - 0.85]) {
    for (const x of [-w - 0.02, w - 0.2]) s.cylinder(M.metal, [x, 0.34, z], 0.33, 0.22, 'x', 10);
  }
  for (const x of [-w + 0.15, w - 0.45]) {
    s.box(M.headlight, [x, bodyHeight - 0.3, l], [x + 0.3, bodyHeight - 0.15, l + 0.02]);
    s.box(M.taillight, [x, bodyHeight - 0.25, -l - 0.02], [x + 0.3, bodyHeight - 0.1, -l]);
  }
  return s;
}

// --- glTF writing ------------------------------------------------------------------

interface Textures {
  diff: Texture;
  normal: Texture;
  rough: Texture;
}

async function textureSet(doc: Document, name: string): Promise<Textures> {
  const load = async (map: string) =>
    doc
      .createTexture(`${name}_${map}`)
      .setImage(await readFile(join(SRC, `${name}_${map}_1k.jpg`)))
      .setMimeType('image/jpeg');
  return { diff: await load('diff'), normal: await load('nor_gl'), rough: await load('rough') };
}

/** The shared materials, by name. The lab adds its night shaders to some of them. */
async function materials(doc: Document, withFacade: boolean): Promise<Map<string, Material>> {
  const strength = doc.createExtension(KHRMaterialsEmissiveStrength);
  const glow = (name: string, color: [number, number, number], power: number): Material =>
    doc
      .createMaterial(name)
      .setBaseColorFactor([0, 0, 0, 1])
      .setEmissiveFactor(color)
      .setExtension(
        'KHR_materials_emissive_strength',
        strength.createEmissiveStrength().setEmissiveStrength(power),
      );
  const plain = (
    name: string,
    color: [number, number, number],
    metal: number,
    rough: number,
  ): Material =>
    doc
      .createMaterial(name)
      .setBaseColorFactor([...color, 1])
      .setMetallicFactor(metal)
      .setRoughnessFactor(rough);

  const list: Material[] = [
    plain(M.metal, [0.16, 0.17, 0.19], 0.7, 0.45),
    plain(M.concrete, [0.42, 0.42, 0.4], 0, 0.9),
    plain(M.shopGlass, [0.02, 0.025, 0.03], 0, 0.08),
    plain(M.curtain, [0.06, 0.08, 0.1], 0.6, 0.12),
    plain(M.carPaint, [0.8, 0.8, 0.8], 0.5, 0.3),
    plain(M.carGlass, [0.01, 0.012, 0.015], 0, 0.05),
    glow(M.lampGlow, [1, 0.86, 0.66], 8),
    glow(M.headlight, [1, 0.95, 0.85], 10),
    glow(M.taillight, [1, 0.06, 0.08], 6),
  ];
  if (withFacade) {
    // Real photo-scanned concrete panels; metal/rough packing: roughness is read
    // from the green channel, and metalness (blue) is switched off by the factor.
    const t = await textureSet(doc, 'concrete_panels');
    list.push(
      doc
        .createMaterial(M.facade)
        .setBaseColorTexture(t.diff)
        .setNormalTexture(t.normal)
        .setMetallicRoughnessTexture(t.rough)
        .setMetallicFactor(0)
        .setRoughnessFactor(1),
    );
  }
  return new Map(list.map((m) => [m.getName(), m]));
}

/** Adds one model (a node with one mesh, one primitive per material). */
function addModel(doc: Document, name: string, shapes: Shapes, mats: Map<string, Material>): void {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const mesh = doc.createMesh(name);
  for (const [materialName, part] of shapes.parts) {
    const material = mats.get(materialName);
    if (!material) throw new Error(`${name}: unknown material ${materialName}`);
    const accessor = (
      type: 'VEC3' | 'VEC2' | 'SCALAR',
      data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>,
    ) => doc.createAccessor().setType(type).setArray(data).setBuffer(buffer);
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setAttribute('POSITION', accessor('VEC3', new Float32Array(part.positions)))
        .setAttribute('NORMAL', accessor('VEC3', new Float32Array(part.normals)))
        .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array(part.uvs)))
        .setIndices(accessor('SCALAR', new Uint32Array(part.indices)))
        .setMaterial(material),
    );
  }
  const scene = doc.getRoot().listScenes()[0] ?? doc.createScene('models');
  scene.addChild(doc.createNode(name).setMesh(mesh));
  console.log(`  ${name.padEnd(10)} ${String(shapes.triangles).padStart(6)} triangles`);
}

async function writeGlb(
  file: string,
  models: Record<string, Shapes>,
  withFacade: boolean,
): Promise<void> {
  const doc = new Document();
  doc.createBuffer();
  const mats = await materials(doc, withFacade);
  for (const [name, shapes] of Object.entries(models)) addModel(doc, name, shapes, mats);
  await doc.transform(
    prune(),
    dedup(),
    weld(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 85 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const bytes = await io.writeBinary(doc);
  await writeFile(join(OUT, file), bytes);
  console.log(`${file}: ${(bytes.length / 1024).toFixed(0)} KB`);
}

// --- Plain textures ------------------------------------------------------------------

/** Road and sidewalk textures as WebP. Normal maps keep more quality: artefacts show. */
async function writeTextures(): Promise<void> {
  await mkdir(join(OUT, 'tex'), { recursive: true });
  for (const name of ['asphalt_02', 'concrete_pavement']) {
    for (const map of ['diff', 'nor_gl', 'rough']) {
      const out = join(OUT, 'tex', `${name}_${map}.webp`);
      await sharp(join(SRC, `${name}_${map}_1k.jpg`))
        .webp({ quality: map === 'nor_gl' ? 90 : 80 })
        .toFile(out);
      console.log(`tex/${name}_${map}.webp: ${((await stat(out)).size / 1024).toFixed(0)} KB`);
    }
  }
}

async function main(): Promise<void> {
  await MeshoptEncoder.ready;
  await mkdir(join(OUT, 'basis'), { recursive: true });
  console.log('Buildings');
  await writeGlb(
    'buildings.glb',
    { slab: slab(), stepped: stepped(), midrise: midrise(), curtain: curtain(), shops: shops() },
    true,
  );
  console.log('Props');
  await writeGlb(
    'props.glb',
    {
      lamp: lamp(),
      bench: bench(),
      acUnit: acUnit(),
      barrier: barrier(),
      bollard: bollard(),
      sedan: car(4.5, 1.82, 0.95, 1.45, 1.35, 0.9),
      van: car(5, 1.95, 1.2, 2.05, 1.0, 0.3),
    },
    false,
  );
  await writeTextures();
  await copyFile(join(SRC, 'modern_buildings_night_1k.hdr'), join(OUT, 'night.hdr'));
  // The KTX2 decoder, served next to the assets (only downloaded if a KTX2 texture is used).
  for (const file of ['basis_transcoder.js', 'basis_transcoder.wasm']) {
    await copyFile(
      join('node_modules/three/examples/jsm/libs/basis', file),
      join(OUT, 'basis', file),
    );
  }
}

await main();
