import * as THREE from 'three';

/**
 * Rough GPU memory used by the scene. Browsers don't report real GPU memory, and
 * Three.js only counts objects (renderer.info.memory), so we add up the sizes of what
 * we've uploaded: geometry buffers, textures (with their smaller mipmap copies), and
 * the off-screen images the effects render into. Good to within maybe 20%.
 */

export interface GpuMemory {
  geometry: number;
  textures: number;
  targets: number;
  total: number;
}

/** Bytes per pixel of an RGBA texture of this data type. */
function bytesPerPixel(type: THREE.TextureDataType): number {
  if (type === THREE.FloatType) return 16;
  if (type === THREE.HalfFloatType) return 8;
  return 4;
}

function textureBytes(texture: THREE.Texture): number {
  const image = texture.image as {
    width?: number;
    height?: number;
    depth?: number;
    data?: ArrayBufferView;
  } | null;
  if (texture instanceof THREE.CompressedTexture) {
    return texture.mipmaps.reduce((sum, m) => sum + (m.data as ArrayBufferView).byteLength, 0);
  }
  if (image?.data) return image.data.byteLength;
  const w = image?.width ?? 0;
  const h = image?.height ?? 0;
  const d = image?.depth ?? 1;
  // Mipmaps (smaller copies for distant surfaces) add a third.
  const mips = texture.generateMipmaps && texture.minFilter !== THREE.LinearFilter ? 4 / 3 : 1;
  return w * h * d * bytesPerPixel(texture.type) * mips;
}

function targetBytes(target: THREE.WebGLRenderTarget): number {
  const pixels = target.width * target.height;
  const color = target.textures.reduce((sum, t) => sum + pixels * bytesPerPixel(t.type), 0);
  const depth = target.depthBuffer ? pixels * 4 : 0;
  // Multisampled targets keep a full copy per sample.
  const samples = Math.max(1, target.samples);
  return (color + depth) * (samples > 1 ? samples + 1 : 1);
}

/** Finds render targets held by an object (a pass), including inside arrays. */
function targetsIn(owner: object, found: Set<THREE.WebGLRenderTarget>): void {
  for (const value of Object.values(owner)) {
    if (value instanceof THREE.WebGLRenderTarget) found.add(value);
    else if (Array.isArray(value))
      for (const v of value) if (v instanceof THREE.WebGLRenderTarget) found.add(v);
  }
}

export function estimateGpuMemory(
  scene: THREE.Scene,
  owners: readonly object[],
  canvas: { width: number; height: number; samples: number },
): GpuMemory {
  const geometries = new Set<THREE.BufferGeometry>();
  const textures = new Set<THREE.Texture>();
  const extraBuffers = new Set<THREE.BufferAttribute>();
  const collect = (value: unknown) => {
    if (value instanceof THREE.Texture) textures.add(value);
  };
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (object instanceof THREE.InstancedMesh) {
      extraBuffers.add(object.instanceMatrix);
      if (object.instanceColor) extraBuffers.add(object.instanceColor);
    }
    const materials = mesh.material ? ([] as THREE.Material[]).concat(mesh.material) : [];
    for (const material of materials) {
      Object.values(material).forEach(collect);
      if (material instanceof THREE.ShaderMaterial) {
        Object.values(material.uniforms).forEach((u) => collect((u as { value: unknown }).value));
      }
    }
  });
  if (scene.environment) textures.add(scene.environment);

  let geometry = 0;
  for (const g of geometries) {
    for (const attribute of Object.values(g.attributes)) {
      geometry += (attribute as THREE.BufferAttribute).array.byteLength;
    }
    if (g.index) geometry += g.index.array.byteLength;
  }
  for (const b of extraBuffers) geometry += b.array.byteLength;

  let textureTotal = 0;
  for (const t of textures) textureTotal += textureBytes(t);

  const targets = new Set<THREE.WebGLRenderTarget>();
  for (const owner of owners) targetsIn(owner, targets);
  // The canvas itself: colour + depth, times the anti-aliasing samples.
  let targetTotal = canvas.width * canvas.height * 8 * Math.max(1, canvas.samples);
  for (const t of targets) targetTotal += targetBytes(t);

  return {
    geometry,
    textures: textureTotal,
    targets: targetTotal,
    total: geometry + textureTotal + targetTotal,
  };
}
