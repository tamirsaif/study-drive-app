import * as THREE from 'three';
import type { City } from '../sim/city/generateCity';
import type { District } from '../sim/city/districts';
import {
  distance,
  offsetPolyline,
  polylineLength,
  slicePolyline,
  type Polyline,
  type Rect,
} from '../sim/geometry';
import { halfWidth, LANE_WIDTH, SIDEWALK_WIDTH } from '../sim/roads/profiles';
import type { RoadType } from '../sim/roads/types';
import { toWorld } from './coords';

/**
 * Builds the grey-box city from the simulation's layout. Everything is merged so the
 * whole city is a handful of draw calls: one mesh for all road surfaces, one for all
 * lane markings, and one instanced mesh each for sidewalks, lot surfaces and buildings.
 */

const ROAD_COLORS: Record<RoadType, string> = {
  local: '#5b5e66',
  arterial: '#52555d',
  highway: '#4a4d55',
  ramp: '#54575f',
};
const BUILDING_COLORS: Record<District, string> = {
  downtown: '#9aa4b8',
  commercial: '#d9b98c',
  residential: '#d6c6a6',
  suburban: '#ebe0cc',
};
const GROUND_COLOR = '#8ea878';
const SIDEWALK_COLOR = '#c9c7c0';
const LOT_COLORS = { buildings: '#bdb7a8', park: '#6fa85a', parkingLot: '#62656c' } as const;

/** Heights (m) of the layers, small steps apart so surfaces never flicker. */
const Y = { ground: 0, patch: 0.015, road: 0.02, turn: 0.025, marking: 0.04 } as const;
const SIDEWALK_HEIGHT = 0.15;
const LOT_SURFACE = 0.02;

const DASH = 3;
const DASH_GAP = 6;
const MARK_HALF_WIDTH = 0.07;

export interface CityMesh {
  group: THREE.Group;
  dispose(): void;
}

export function buildCityMesh(city: City): CityMesh {
  const group = new THREE.Group();
  group.name = 'city';

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000),
    new THREE.MeshLambertMaterial({ color: GROUND_COLOR }),
  );
  ground.rotation.x = -Math.PI / 2;
  group.add(ground);

  group.add(roadSurfaces(city), laneMarkings(city));
  group.add(blockSlabs(city), buildingBoxes(city));

  return {
    group,
    dispose() {
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          (obj.material as THREE.Material).dispose();
        }
      });
    },
  };
}

/** Flat triangles collected with per-vertex colours, turned into one geometry. */
class FlatMesh {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly color = new THREE.Color();

  /**
   * A strip along `line` between two sideways offsets (positive = right of travel).
   * Triangles are wound counter-clockwise seen from above, so they face up.
   */
  ribbon(line: Polyline, inner: number, outer: number, y: number, color: string): void {
    const left = offsetPolyline(line, inner);
    const right = offsetPolyline(line, outer);
    this.color.set(color);
    for (let i = 1; i < left.length; i++) {
      const a = left[i - 1];
      const b = left[i];
      const c = right[i];
      const d = right[i - 1];
      if (!a || !b || !c || !d) continue;
      this.triangle([a, d, c], y);
      this.triangle([a, c, b], y);
    }
  }

  /** An axis-aligned rectangle on the map. */
  rect(r: Rect, y: number, color: string): void {
    this.color.set(color);
    const a = { x: r.minX, y: r.maxY };
    const b = { x: r.maxX, y: r.maxY };
    const c = { x: r.maxX, y: r.minY };
    const d = { x: r.minX, y: r.minY };
    this.triangle([a, d, c], y);
    this.triangle([a, c, b], y);
  }

  private triangle(points: Array<{ x: number; y: number }>, y: number): void {
    for (const p of points) {
      this.positions.push(...toWorld(p, y));
      this.colors.push(this.color.r, this.color.g, this.color.b);
    }
  }

  build(): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }));
  }
}

/**
 * Road surfaces: each direction of a street covers its own half (centerline to curb),
 * each turn curve covers a lane, and a square patch fills each grid intersection.
 */
function roadSurfaces(city: City): THREE.Mesh {
  const mesh = new FlatMesh();
  const { nodes, edges, movements } = city.graph;

  for (const node of nodes) {
    if (node.kind !== 'intersection' && node.kind !== 'bend' && node.kind !== 'rampJunction') {
      continue;
    }
    const out = edges[node.outEdges[0] ?? -1];
    const start = out?.centerline[0];
    if (!out || !start) continue;
    // The roads stop this far from the node; the patch fills that square.
    const trim = distance(node.pos, start);
    let widest: RoadType = 'local';
    for (const id of [...node.inEdges, ...node.outEdges]) {
      const type = edges[id]?.type;
      if (type && halfWidth(type) > halfWidth(widest)) widest = type;
    }
    const { x, y } = node.pos;
    mesh.rect(
      { minX: x - trim, maxX: x + trim, minY: y - trim, maxY: y + trim },
      Y.patch,
      ROAD_COLORS[widest],
    );
  }

  for (const edge of edges) {
    const hw = halfWidth(edge.type);
    if (edge.type === 'ramp') mesh.ribbon(edge.centerline, -hw, hw, Y.road, ROAD_COLORS.ramp);
    else mesh.ribbon(edge.centerline, 0, hw, Y.road, ROAD_COLORS[edge.type]);
  }

  const halfLane = LANE_WIDTH / 2 + 0.3;
  for (const m of movements) {
    const type = edges[m.fromEdge]?.type ?? 'local';
    mesh.ribbon(m.path, -halfLane, halfLane, Y.turn, ROAD_COLORS[type]);
  }
  return mesh.build();
}

/** Dashed yellow centre lines on two-way streets and dashed white lines between lanes. */
function laneMarkings(city: City): THREE.Mesh {
  const mesh = new FlatMesh();
  for (const edge of city.graph.edges) {
    if (edge.twin !== null && edge.id < edge.twin) {
      dashes(mesh, edge.centerline, 0, '#e8c547');
    }
    for (let i = 1; i < edge.lanes; i++) {
      const between = ((edge.laneOffsets[i - 1] ?? 0) + (edge.laneOffsets[i] ?? 0)) / 2;
      dashes(mesh, edge.centerline, between, '#f2f2f2');
    }
  }
  return mesh.build();
}

function dashes(mesh: FlatMesh, line: Polyline, offset: number, color: string): void {
  const total = polylineLength(line);
  for (let s = DASH_GAP / 2; s + DASH < total; s += DASH + DASH_GAP) {
    const piece = slicePolyline(line, s, s + DASH);
    mesh.ribbon(piece, offset - MARK_HALF_WIDTH, offset + MARK_HALF_WIDTH, Y.marking, color);
  }
}

/** Raised sidewalks around every block, with the lot surface (plaza, park, car park) on top. */
function blockSlabs(city: City): THREE.Group {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const count = city.blocks.length;
  const sidewalks = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial(), count);
  const lots = new THREE.InstancedMesh(box.clone(), new THREE.MeshLambertMaterial(), count);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  city.blocks.forEach((block, i) => {
    const r = block.lot;
    const outer: Rect = {
      minX: r.minX - SIDEWALK_WIDTH,
      maxX: r.maxX + SIDEWALK_WIDTH,
      minY: r.minY - SIDEWALK_WIDTH,
      maxY: r.maxY + SIDEWALK_WIDTH,
    };
    sidewalks.setMatrixAt(i, boxMatrix(matrix, outer, 0, SIDEWALK_HEIGHT));
    sidewalks.setColorAt(i, color.set(SIDEWALK_COLOR));
    lots.setMatrixAt(i, boxMatrix(matrix, r, SIDEWALK_HEIGHT, SIDEWALK_HEIGHT + LOT_SURFACE));
    lots.setColorAt(i, color.set(LOT_COLORS[block.use]));
  });
  const group = new THREE.Group();
  group.add(sidewalks, lots);
  return group;
}

/** Every building as one instanced box, coloured by district with slight variation. */
function buildingBoxes(city: City): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshLambertMaterial(),
    city.buildings.length,
  );
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  city.buildings.forEach((b, i) => {
    const base = SIDEWALK_HEIGHT + LOT_SURFACE;
    mesh.setMatrixAt(i, boxMatrix(matrix, b.footprint, base, base + b.height));
    color.set(BUILDING_COLORS[b.district]).offsetHSL(0, 0, (b.shade - 0.5) * 0.12);
    mesh.setColorAt(i, color);
  });
  return mesh;
}

/** Matrix that turns a unit cube into a box over `r` from height y0 to y1. */
function boxMatrix(matrix: THREE.Matrix4, r: Rect, y0: number, y1: number): THREE.Matrix4 {
  const [x, , z] = toWorld({ x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 });
  return matrix.compose(
    new THREE.Vector3(x, (y0 + y1) / 2, z),
    new THREE.Quaternion(),
    new THREE.Vector3(r.maxX - r.minX, y1 - y0, r.maxY - r.minY),
  );
}
