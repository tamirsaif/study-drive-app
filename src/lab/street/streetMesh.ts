import * as THREE from 'three';
import type { PbrTextures } from './assets';
import { STREET } from './layout';
import { addWetness } from './materials';
import { Shapes, type Part } from './shapes';

/**
 * The street surface: asphalt, painted markings and raised sidewalks with curbs.
 * Built from plain rectangles in map coordinates (x east, y north), drawn in world
 * coordinates (x, up, −y). Three meshes, so three draw calls.
 */

const { roadHalfWidth: ROAD, sidewalkWidth: WALK, crossHalfWidth: CROSS, crossLength } = STREET;
const MARK_HEIGHT = 0.012;
const WHITE = new THREE.Color('#d9d8cf');
const AMBER = new THREE.Color('#d8a23a');

export interface StreetMesh {
  group: THREE.Group;
  /** The meshes that should reflect (for screen-space reflections). */
  reflective: THREE.Mesh[];
  dispose(): void;
}

export function buildStreetMesh(asphalt: PbrTextures, paving: PbrTextures): StreetMesh {
  const group = new THREE.Group();
  group.name = 'street';

  const roadMaterial = new THREE.MeshStandardMaterial({ ...asphalt, roughness: 1, metalness: 0 });
  addWetness(roadMaterial, 1, 6);
  const road = new THREE.Mesh(toGeometry(roadShapes()), roadMaterial);
  road.name = 'road';

  const paintMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
  paintMaterial.polygonOffset = true;
  paintMaterial.polygonOffsetFactor = -2;
  addWetness(paintMaterial, 1, 6);
  const paint = new THREE.Mesh(markingGeometry(), paintMaterial);
  paint.name = 'markings';

  const walkMaterial = new THREE.MeshStandardMaterial({ ...paving, roughness: 1, metalness: 0 });
  addWetness(walkMaterial, 0.5, 3);
  const walks = new THREE.Mesh(toGeometry(sidewalkShapes()), walkMaterial);
  walks.name = 'sidewalks';

  // Dark ground under and between the buildings, so there's never a hole to the void.
  const groundMaterial = new THREE.MeshStandardMaterial({ color: '#0b0b0e', roughness: 0.9 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1800, 1800), groundMaterial);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.name = 'ground';

  group.add(road, paint, walks, ground);
  const meshes = [road, paint, walks, ground];
  return {
    group,
    reflective: [road, paint, walks],
    dispose: () => {
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    },
  };
}

/** A flat rectangle in map coordinates at height h. */
function flat(
  s: Shapes,
  material: string,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  h: number,
): void {
  s.quad(material, [x0, h, -y0], [x1, h, -y0], [x1, h, -y1], [x0, h, -y1], [0, 1, 0]);
}

/** The main street and the cross streets, without overlaps (overlaps would flicker). */
function roadShapes(): Shapes {
  const s = new Shapes();
  flat(s, 'road', -STREET.halfLength, STREET.halfLength, -ROAD, ROAD, 0);
  for (const x of STREET.crossStreets) {
    flat(s, 'road', x - CROSS, x + CROSS, ROAD, crossLength, 0);
    flat(s, 'road', x - CROSS, x + CROSS, -crossLength, -ROAD, 0);
  }
  return s;
}

/**
 * Sidewalks are boxes as tall as the curb. The main street's stop at the cross
 * streets' sidewalks, which own the corners.
 */
function sidewalkShapes(): Shapes {
  const s = new Shapes();
  const h = STREET.curbHeight;
  const edges = [
    -STREET.halfLength,
    ...STREET.crossStreets.flatMap((x) => [x - CROSS - WALK, x + CROSS + WALK]),
    STREET.halfLength,
  ];
  for (let i = 0; i < edges.length; i += 2) {
    const a = edges[i] as number;
    const b = edges[i + 1] as number;
    s.box('walk', [a, 0, -(ROAD + WALK)], [b, h, -ROAD]);
    s.box('walk', [a, 0, ROAD], [b, h, ROAD + WALK]);
  }
  for (const x of STREET.crossStreets) {
    for (const [x0, x1] of [
      [x - CROSS - WALK, x - CROSS],
      [x + CROSS, x + CROSS + WALK],
    ] as const) {
      s.box('walk', [x0, 0, -crossLength], [x1, h, -ROAD]);
      s.box('walk', [x0, 0, ROAD], [x1, h, crossLength]);
    }
  }
  return s;
}

/**
 * Lane markings: dashed white lines between lanes, a double amber line in the
 * middle, white edge lines, and zebra crossings before each intersection.
 */
function markingGeometry(): THREE.BufferGeometry {
  const white = new Shapes();
  const amber = new Shapes();
  const inJunction = (x0: number, x1: number) =>
    STREET.crossStreets.some((cx) => x1 > cx - CROSS - 4.5 && x0 < cx + CROSS + 4.5);
  const along = (s: Shapes, y: number, width: number, dash: number, gap: number) => {
    for (let x = -STREET.halfLength; x < STREET.halfLength; x += dash + gap) {
      const x1 = Math.min(x + dash, STREET.halfLength);
      if (!inJunction(x, x1)) flat(s, 'paint', x, x1, y - width / 2, y + width / 2, MARK_HEIGHT);
    }
  };
  along(white, STREET.laneWidth, 0.14, 3, 6);
  along(white, -STREET.laneWidth, 0.14, 3, 6);
  along(white, ROAD - 0.35, 0.15, 2, 0);
  along(white, -ROAD + 0.35, 0.15, 2, 0);
  along(amber, 0.14, 0.12, 2, 0);
  along(amber, -0.14, 0.12, 2, 0);
  for (const cx of STREET.crossStreets) {
    for (const side of [-1, 1]) {
      // Zebra: stripes along the road, side by side across it.
      const x0 = cx + side * (CROSS + 1);
      const x1 = cx + side * (CROSS + 4);
      for (let y = -ROAD + 0.6; y < ROAD - 0.6; y += 1.2) {
        flat(white, 'paint', Math.min(x0, x1), Math.max(x0, x1), y, y + 0.6, MARK_HEIGHT);
      }
    }
    // Centre lines on the cross streets.
    for (const sign of [-1, 1]) {
      const y0 = sign > 0 ? ROAD + 4.5 : -crossLength;
      const y1 = sign > 0 ? crossLength : -ROAD - 4.5;
      flat(amber, 'paint', cx - 0.2, cx - 0.08, y0, y1, MARK_HEIGHT);
      flat(amber, 'paint', cx + 0.08, cx + 0.2, y0, y1, MARK_HEIGHT);
    }
  }
  const geometry = toGeometry(white, amber);
  return geometry;
}

/** Merges builder output into one geometry; with two builders, colours them white and amber. */
function toGeometry(...builders: Shapes[]): THREE.BufferGeometry {
  const parts: { part: Part; color: THREE.Color }[] = [];
  builders.forEach((b, i) => {
    for (const part of b.parts.values()) parts.push({ part, color: i === 0 ? WHITE : AMBER });
  });
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (const { part, color } of parts) {
    const base = positions.length / 3;
    positions.push(...part.positions);
    normals.push(...part.normals);
    uvs.push(...part.uvs);
    for (let i = 0; i < part.positions.length / 3; i++) colors.push(color.r, color.g, color.b);
    indices.push(...part.indices.map((i) => i + base));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}
