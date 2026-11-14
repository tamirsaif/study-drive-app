import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

/**
 * Loading for the street lab: compressed glTF models, textures and the night sky,
 * plus the helper that turns one loaded model into instanced meshes.
 */

export const ASSET_BASE = `${import.meta.env.BASE_URL}lab/street/`;

export interface Loaders {
  gltf: GLTFLoader;
  texture: THREE.TextureLoader;
  hdr: HDRLoader;
  dispose(): void;
}

/**
 * glTF loader with both decoders attached:
 * - Meshopt: geometry stored compactly; the decoder is a small WebAssembly module.
 * - KTX2 (Basis): textures that stay compressed in GPU memory. Its transcoder is only
 *   downloaded the first time a model actually contains a KTX2 texture.
 */
export function createLoaders(renderer: THREE.WebGLRenderer): Loaders {
  const ktx2 = new KTX2Loader().setTranscoderPath(`${ASSET_BASE}basis/`).detectSupport(renderer);
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2);
  return {
    gltf,
    texture: new THREE.TextureLoader(),
    hdr: new HDRLoader(),
    dispose: () => ktx2.dispose(),
  };
}

export async function loadModels(loaders: Loaders, file: string): Promise<GLTF> {
  return loaders.gltf.loadAsync(`${ASSET_BASE}${file}`);
}

export interface PbrTextures {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

/** A tiling colour / normal / roughness texture set (WebP files from the build). */
export async function loadPbrTextures(
  loaders: Loaders,
  name: string,
  renderer: THREE.WebGLRenderer,
): Promise<PbrTextures> {
  const load = async (map: string, color: boolean): Promise<THREE.Texture> => {
    const texture = await loaders.texture.loadAsync(`${ASSET_BASE}tex/${name}_${map}.webp`);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    // Only the colour texture holds colours; the others hold data and must not be
    // converted from sRGB, or normals and roughness come out wrong.
    texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    // Sharper at grazing angles: the road is almost always seen at a shallow angle.
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return texture;
  };
  const [map, normalMap, roughnessMap] = await Promise.all([
    load('diff', true),
    load('nor_gl', false),
    load('rough', false),
  ]);
  return { map, normalMap, roughnessMap };
}

/** The night HDRI, prefiltered for reflections (blurrier copies for rougher surfaces). */
export async function loadEnvironment(
  loaders: Loaders,
  renderer: THREE.WebGLRenderer,
): Promise<THREE.Texture> {
  const hdr = await loaders.hdr.loadAsync(`${ASSET_BASE}night.hdr`);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(hdr).texture;
  hdr.dispose();
  pmrem.dispose();
  return env;
}

/** A mesh inside a model, with its transform relative to the model's parent. */
interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  matrix: THREE.Matrix4;
}

function partsOf(model: THREE.Object3D): ModelPart[] {
  model.updateMatrixWorld(true);
  // Relative to the model's parent, not the model itself: Meshopt stores positions
  // as small integers and puts the scale that restores real meters on the model's
  // own node, so that transform must be kept.
  const toModel = (model.parent?.matrixWorld ?? new THREE.Matrix4()).clone().invert();
  const parts: ModelPart[] = [];
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    parts.push({
      geometry: object.geometry as THREE.BufferGeometry,
      material: object.material as THREE.Material,
      // Includes the scale Meshopt's quantization puts on the node.
      matrix: toModel.clone().multiply(object.matrixWorld),
    });
  });
  return parts;
}

/**
 * Turns one model into instanced meshes: one per part (material), each drawing every
 * copy in a single draw call. 40 buildings of 3 materials cost 3 draw calls, not 120.
 */
export function instanceModel(
  model: THREE.Object3D,
  transforms: readonly THREE.Matrix4[],
): THREE.InstancedMesh[] {
  return partsOf(model).map((part) => {
    const mesh = new THREE.InstancedMesh(part.geometry, part.material, transforms.length);
    mesh.name = `${model.name}/${part.material.name}`;
    const m = new THREE.Matrix4();
    transforms.forEach((t, i) => mesh.setMatrixAt(i, m.multiplyMatrices(t, part.matrix)));
    mesh.instanceMatrix.needsUpdate = true;
    // Bounds of all copies together, so the GPU skips the batch only when all are off-screen.
    mesh.computeBoundingSphere();
    mesh.userData.partMatrix = part.matrix;
    return mesh;
  });
}

/** Moves instance i of an instanced model (all its parts) to a new transform. */
export function setInstance(
  parts: THREE.InstancedMesh[],
  i: number,
  transform: THREE.Matrix4,
): void {
  const m = new THREE.Matrix4();
  for (const mesh of parts) {
    mesh.setMatrixAt(i, m.multiplyMatrices(transform, mesh.userData.partMatrix as THREE.Matrix4));
    mesh.instanceMatrix.needsUpdate = true;
  }
}

/** A model by name from a loaded file. */
export function modelNamed(gltf: GLTF, name: string): THREE.Object3D {
  const model = gltf.scene.getObjectByName(name);
  if (!model) throw new Error(`Model "${name}" is missing from the file`);
  return model;
}

/**
 * Bytes downloaded so far, from the browser's own resource timing. `lab` counts only
 * the street lab's assets; `total` counts everything (in dev this includes unbundled,
 * unminified source, so it's much bigger than a real build).
 */
export function downloadedBytes(): { lab: number; total: number } {
  let lab = 0;
  let total = 0;
  const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  const nav = performance.getEntriesByType('navigation') as PerformanceResourceTiming[];
  for (const e of [...nav, ...entries]) {
    // transferSize is 0 for cached files; then fall back to the compressed body size.
    const bytes = e.transferSize || e.encodedBodySize || 0;
    total += bytes;
    if (e.name.includes('/lab/street/')) lab += bytes;
  }
  return { lab, total };
}
