import * as THREE from 'three';
import type { BlockUse, District } from '../sim/city/districts';
import type { LandmarkKind } from '../sim/city/landmarks';
import type { City } from '../sim/city/generateCity';
import {
  add,
  at,
  distance,
  fromHeading,
  offsetPolyline,
  pointAlong,
  polylineLength,
  slicePolyline,
  type Polyline,
  type Rect,
  scale,
  sub,
  type Vec2,
} from '../sim/geometry';
import { LOT_SPOT_DEPTH, LOT_SPOT_WIDTH } from '../sim/roads/parking';
import { liftAt, RAMP_DECK } from '../sim/roads/bridges';
import { hasCrosswalk, zebraStrip } from '../sim/roads/crosswalks';
import {
  CAR_PARK_TOP,
  DRIVEWAY_WIDTH,
  halfWidth,
  LANE_WIDTH,
  PROFILES,
  SIDEWALK_HEIGHT,
  SIDEWALK_WIDTH,
} from '../sim/roads/profiles';
import type { RoadType } from '../sim/roads/types';
import { BUILDING_STYLE, createBuildingMaterial } from './buildingMaterial';
import { buildBillboards } from './billboards';
import { buildStands } from './stands';
import { buildParkPaths } from './parkPaths';
import { buildCityProps } from './cityProps';
import { chunked } from './chunks';
import { buildLandmarks } from './landmarks';
import { toWorld } from './coords';
import { buildSceneryView } from './scenery';
import { densify, SolidBuilder } from './scenery/solidBuilder';

/**
 * Builds the 3D city from the simulation's layout. Everything is merged or instanced
 * so the whole city is a small number of draw calls. Road markings are batched by
 * map chunk so off-screen paint can be culled.
 */

const ROAD_COLORS: Record<RoadType, string> = {
  local: '#5b5e66',
  arterial: '#52555d',
  highway: '#4a4d55',
  // Same asphalt as the highway, so a ramp splitting off shows no patch.
  ramp: '#4a4d55',
};
const BUILDING_COLORS: Record<District, string> = {
  downtown: '#a7b1c4',
  commercial: '#d9b98c',
  residential: '#d8c3a0',
  suburban: '#efe4cf',
};
const ROOF_COLORS = ['#9a5b4b', '#6d5a50', '#5b6573', '#8a6a4a'];
const GROUND_COLOR = '#8ea878';
const SIDEWALK_COLOR = '#c9c7c0';
const LOT_COLORS: Record<Exclude<BlockUse, 'landmark'> | LandmarkKind, string> = {
  buildings: '#bdb7a8',
  park: '#6fa85a',
  parkingLot: '#62656c',
  // Paving for squares and the stadium forecourt, grass round the pond and the wheel.
  plaza: '#b9b3a6',
  tower: '#a9a59d',
  stadium: '#8f8d88',
  pond: '#6fa85a',
  wheel: '#7aa865',
};

/** Heights (m) of the layers, small steps apart so surfaces never flicker. */
const Y = { ground: 0, patch: 0.015, road: 0.02, turn: 0.025, ramp: 0.03, marking: 0.04 } as const;
const LOT_SURFACE = 0.02;
const BUILDING_BASE = SIDEWALK_HEIGHT + LOT_SURFACE;
/** Painted bay lines: width, and how high above the car park surface (m). */
const BAY_LINE_HALF_WIDTH = 0.06;
const BAY_LINE_Y = CAR_PARK_TOP + 0.012;

const DASH = 3;
const DASH_GAP = 6;
const MARK_HALF_WIDTH = 0.07;
/** Zebra crossings: stripe width and gap (m). Where they sit is in sim/roads/crosswalks. */
const ZEBRA_STRIPE = 0.5;
const ZEBRA_GAP = 0.6;
/** The white stop line across the lanes where cars wait at a junction (m). */
const STOP_LINE_WIDTH = 0.4;
/** Bridge pillars every this many meters where the deck is high enough. */
const PILLAR_SPACING = 22;

export interface CityMesh {
  group: THREE.Group;
  /** 0 (day) to 1 (night): lit windows, streetlights. */
  setNight(night: number): void;
  /** 0 (dry) to 1 (soaked): darker, shinier roads and ground. */
  setWet(wet: number): void;
  /** The sky that water reflects: horizon colour, moon colour, direction to the moon. */
  setSky(horizon: string, moon: string, moonDir: THREE.Vector3): void;
  /** Slow animation (neon, Ferris wheels, water). `time` in seconds. */
  update(time: number, camera: THREE.Vector3): void;
  dispose(): void;
}

/** How much darker soaked surfaces get (wet asphalt and grass absorb more light). */
const WET_DARKEN = 0.35;

export function buildCityMesh(city: City): CityMesh {
  const group = new THREE.Group();
  group.name = 'city';

  const groundMaterial = new THREE.MeshLambertMaterial({ color: GROUND_COLOR });
  // A waterfront city has its own land, shaped round the sea and the river.
  const scenery = city.scenery ? buildSceneryView(city, city.scenery, BUILDING_BASE) : null;
  if (scenery) {
    group.add(scenery.group);
  } else {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    group.add(ground);
  }

  const roads = roadSurfaces(city);
  // Roads get a material with a shine (specular highlight) that's off when dry, so
  // rain can make them glint under headlights and the low sun without extra passes.
  const roadMaterial = new THREE.MeshPhongMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    specular: '#000000',
    shininess: 30,
  });
  (roads.material as THREE.Material).dispose();
  roads.material = roadMaterial;
  const markings = laneMarkings(city);
  roads.receiveShadow = true;
  const buildings = buildingMeshes(city);
  const props = buildCityProps(city);
  const landmarks = buildLandmarks(city.landmarks, BUILDING_BASE);
  group.add(roads, markings, blockSlabs(city), rampBridges(city), buildings.group, props.group);
  if (city.landmarks.length > 0) group.add(landmarks.group);
  const billboards = buildBillboards(city.billboards);
  group.add(billboards.group);
  const stands = buildStands(city.stands);
  group.add(stands.group);
  const parkPaths = buildParkPaths(city.parks);
  group.add(parkPaths.group);

  return {
    group,
    setNight(night) {
      buildings.setNight(night);
      props.setNight(night);
      landmarks.setNight(night);
      billboards.setNight(night);
      stands.setNight(night);
      parkPaths.setNight(night);
      scenery?.setNight(night);
    },
    setSky(horizon, moon, moonDir) {
      scenery?.setSky(horizon, moon, moonDir);
    },
    update(time, camera) {
      landmarks.update(time);
      buildings.update(time);
      props.update(camera);
      stands.update(camera);
      parkPaths.update(camera);
      scenery?.update(time, camera);
    },
    setWet(wet) {
      roadMaterial.color.setScalar(1 - WET_DARKEN * wet);
      roadMaterial.specular.setScalar(0.45 * wet);
      roadMaterial.shininess = 30 + 50 * wet;
      groundMaterial.color.set(GROUND_COLOR).multiplyScalar(1 - 0.5 * WET_DARKEN * wet);
      props.setWet(wet);
      parkPaths.setWet(wet);
    },
    dispose() {
      billboards.dispose();
      stands.dispose();
      parkPaths.dispose();
      props.dispose();
      landmarks.dispose();
      scenery?.dispose();
      groundMaterial.dispose();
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
  private readonly normals: number[] = [];
  private readonly color = new THREE.Color();

  /**
   * A strip along `line` between two sideways offsets (positive = right of travel).
   * Triangles are wound counter-clockwise seen from above, so they face up.
   * `lift` gives extra height at a distance along the line (for bridges).
   */
  ribbon(
    line: Polyline,
    inner: number,
    outer: number,
    y: number,
    color: string,
    lift?: (d: number) => number,
  ): void {
    const left = offsetPolyline(line, inner);
    const right = offsetPolyline(line, outer);
    this.color.set(color);
    // Distance along the line at each point, for the lift.
    const along: number[] = [0];
    for (let i = 1; i < line.length; i++) {
      along.push(
        (along[i - 1] as number) + distance(line[i - 1] as Polyline[0], line[i] as Polyline[0]),
      );
    }
    const h = (i: number): number => y + (lift ? lift(along[i] ?? 0) : 0);
    // Each point gets the slope of the road there, so light flows smoothly over a
    // bridge instead of showing a band at every piece.
    const n = line.map((_, i) => slopeNormal(line, along, i, lift));
    for (let i = 1; i < left.length; i++) {
      const a = left[i - 1];
      const b = left[i];
      const c = right[i];
      const d = right[i - 1];
      const n0 = n[i - 1];
      const n1 = n[i];
      if (!a || !b || !c || !d || !n0 || !n1) continue;
      this.vertex(a, h(i - 1), n0);
      this.vertex(d, h(i - 1), n0);
      this.vertex(c, h(i), n1);
      this.vertex(a, h(i - 1), n0);
      this.vertex(c, h(i), n1);
      this.vertex(b, h(i), n1);
    }
  }

  /** An axis-aligned rectangle on the map. */
  rect(r: Rect, y: number, color: string): void {
    this.color.set(color);
    const a = { x: r.minX, y: r.maxY };
    const b = { x: r.maxX, y: r.maxY };
    const c = { x: r.maxX, y: r.minY };
    const d = { x: r.minX, y: r.minY };
    for (const p of [a, d, c, a, c, b]) this.vertex(p, y, UP);
  }

  private vertex(p: { x: number; y: number }, height: number, normal: Normal): void {
    this.positions.push(...toWorld(p, height));
    this.colors.push(this.color.r, this.color.g, this.color.b);
    this.normals.push(...normal);
  }

  build(
    material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  ): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    // Bridge decks are seen from below too, so draw both sides.
    return new THREE.Mesh(geometry, material);
  }
}

type Normal = [number, number, number];
const UP: Normal = [0, 1, 0];

/**
 * The upward direction of a road surface at point i of `line` (in 3D world terms),
 * tilted back by the slope of `lift` there. Straight up on flat roads.
 */
function slopeNormal(
  line: Polyline,
  along: number[],
  i: number,
  lift?: (d: number) => number,
): Normal {
  if (!lift) return UP;
  const d = along[i] ?? 0;
  const slope = (lift(d + 0.5) - lift(d - 0.5)) / 1;
  const a = line[Math.max(0, i - 1)] as Vec2;
  const b = line[Math.min(line.length - 1, i + 1)] as Vec2;
  const len = distance(a, b) || 1;
  // Map (x, y) becomes world (x, −z); the normal leans against the way the road climbs.
  const n = new THREE.Vector3((-slope * (b.x - a.x)) / len, 1, (slope * (b.y - a.y)) / len);
  n.normalize();
  return [n.x, n.y, n.z];
}

/**
 * Road surfaces: each direction of a street covers its own half (centerline to curb),
 * each turn curve covers a lane, and a square patch fills each grid intersection.
 * Elevated ramps rise and fall along the same height profile the car follows.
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

  // The highway: one continuous surface round the whole ring (both directions and the
  // middle). Its edges stop short at every on- and off-ramp, which used to leave strips
  // of grass showing through the middle and the shoulders there.
  mesh.ribbon(
    city.highwayRing,
    -halfWidth('highway'),
    halfWidth('highway'),
    Y.road,
    ROAD_COLORS.highway,
  );

  for (const edge of edges) {
    if (edge.type === 'highway') continue;
    const hw = halfWidth(edge.type);
    const lift = liftOf(edge);
    // A bridge's height only follows the line's points, so give it plenty of them.
    const line = lift ? densify(edge.centerline) : edge.centerline;
    if (edge.type === 'ramp') {
      // Ramps sit a hair above the highway they split from, so the two never flicker.
      mesh.ribbon(line, -hw, hw, Y.ramp, ROAD_COLORS.ramp, lift);
    } else {
      mesh.ribbon(line, 0, hw, Y.road, ROAD_COLORS[edge.type], lift);
    }
  }

  const halfLane = LANE_WIDTH / 2 + 0.3;
  for (const m of movements) {
    const type = edges[m.fromEdge]?.type ?? 'local';
    mesh.ribbon(m.path, -halfLane, halfLane, Y.turn, ROAD_COLORS[type]);
  }
  return mesh.build();
}

/** A bridge's height along its length, or undefined for a flat road. */
function liftOf(edge: City['graph']['edges'][number]): ((d: number) => number) | undefined {
  return edge.elevated ? (d) => liftAt(edge, d) : undefined;
}

/**
 * Markings: dashed yellow centre lines on two-way streets, dashed white lines between
 * lanes, and zebra crossings where streets meet at an intersection.
 */
function laneMarkings(city: City): THREE.Group {
  const group = new THREE.Group();
  group.name = 'lane-markings';
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const addBatch = (paint: FlatMesh): void => {
    const mesh = paint.build(material);
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  // Keep each edge's paint in one batch. Three.js derives the frustum bounds from
  // the finished geometry, including long or elevated edges that extend past a cell.
  for (const edges of chunked(city.graph.edges, (edge) => at(edge.centerline, 0))) {
    const paint = new FlatMesh();
    paintEdges(city, edges, paint);
    addBatch(paint);
  }
  const other = new FlatMesh();
  highwayLines(city, other);
  bayLines(city, other);
  addBatch(other);
  return group;
}

function paintEdges(city: City, edges: City['graph']['edges'], mesh: FlatMesh): void {
  for (const edge of edges) {
    const lift = liftOf(edge);
    if (edge.twin !== null && edge.id < edge.twin) {
      dashes(mesh, edge.centerline, 0, '#e8c547', lift);
    }
    for (let i = 1; i < edge.lanes; i++) {
      const between = ((edge.laneOffsets[i - 1] ?? 0) + (edge.laneOffsets[i] ?? 0)) / 2;
      dashes(mesh, edge.centerline, between, '#f2f2f2', lift);
    }
    // At an intersection: a stop line at the end of the lanes, and just past it a zebra
    // crossing the whole street (both directions are drawn from this edge).
    if (hasCrosswalk(city.graph, edge)) {
      const zebra = zebraStrip(edge);
      const hw = halfWidth(edge.type) - 0.4;
      for (let o = 0.3; o + ZEBRA_STRIPE <= hw; o += ZEBRA_STRIPE + ZEBRA_GAP) {
        mesh.ribbon(zebra, o, o + ZEBRA_STRIPE, Y.marking, '#eeeeea');
        mesh.ribbon(zebra, -o - ZEBRA_STRIPE, -o, Y.marking, '#eeeeea');
      }
      const L = polylineLength(edge.centerline);
      const stop = slicePolyline(edge.centerline, L - STOP_LINE_WIDTH - 0.05, L - 0.05);
      const inner = PROFILES[edge.type].medianHalf + 0.15;
      const outer = (edge.laneOffsets[0] ?? 0) + LANE_WIDTH / 2;
      mesh.ribbon(stop, inner, outer, Y.marking, '#eeeeea');
    }
  }
}

/**
 * The highway's solid lines: one each side of the middle barrier, all the way round,
 * and one along the outer edge of the lanes, broken where ramps join or leave.
 */
function highwayLines(city: City, mesh: FlatMesh): void {
  const inner = PROFILES.highway.medianHalf + 0.2;
  mesh.ribbon(city.highwayRing, inner, inner + EDGE_LINE, Y.marking, '#e8c547');
  mesh.ribbon(city.highwayRing, -inner - EDGE_LINE, -inner, Y.marking, '#e8c547');
  for (const edge of city.graph.edges) {
    if (edge.type !== 'highway') continue;
    const outer = (edge.laneOffsets[0] ?? 0) + LANE_WIDTH / 2 + 0.05;
    mesh.ribbon(edge.centerline, outer, outer + EDGE_LINE, Y.marking, '#eeeeea');
  }
}

/** White lines between the bays of each car park, like real painted parking lines. */
function bayLines(city: City, mesh: FlatMesh): void {
  for (const lot of city.lots) {
    for (const id of lot.spots) {
      const spot = city.parking[id];
      if (!spot) continue;
      const along = fromHeading(spot.heading);
      const across = fromHeading(spot.heading + Math.PI / 2);
      // Both side lines of the bay; neighbours share one, drawn twice in the same place.
      for (const side of [-1, 1]) {
        const mid = add(spot.pos, scale(across, (side * LOT_SPOT_WIDTH) / 2));
        const line = [
          sub(mid, scale(along, LOT_SPOT_DEPTH / 2 - 0.15)),
          add(mid, scale(along, LOT_SPOT_DEPTH / 2 - 0.15)),
        ];
        mesh.ribbon(line, -BAY_LINE_HALF_WIDTH, BAY_LINE_HALF_WIDTH, BAY_LINE_Y, '#e9e9e4');
      }
    }
  }
}

function dashes(
  mesh: FlatMesh,
  line: Polyline,
  offset: number,
  color: string,
  lift?: (d: number) => number,
): void {
  const total = polylineLength(line);
  for (let s = DASH_GAP / 2; s + DASH < total; s += DASH + DASH_GAP) {
    // On a bridge each dash follows the slope (one end higher than the other), so it
    // lies on the road instead of stepping down like a stair.
    const piece = lift
      ? densify(slicePolyline(line, s, s + DASH), 1)
      : slicePolyline(line, s, s + DASH);
    const dashLift = lift ? (d: number): number => lift(s + d) : undefined;
    mesh.ribbon(
      piece,
      offset - MARK_HALF_WIDTH,
      offset + MARK_HALF_WIDTH,
      Y.marking,
      color,
      dashLift,
    );
  }
}

/**
 * Raised sidewalks around every block, with the lot surface (plaza, park) on top.
 * Car parks are different: their surface is at road level, so cars drive straight in,
 * and their sidewalk has a gap where the driveway crosses it.
 */
function blockSlabs(city: City): THREE.Group {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const slabs: Array<{ rect: Rect; top: number }> = [];
  const surfaces: Array<{ rect: Rect; bottom: number; top: number; color: string }> = [];
  city.blocks.forEach((block) => {
    const r = block.lot;
    const outer: Rect = {
      minX: r.minX - SIDEWALK_WIDTH,
      maxX: r.maxX + SIDEWALK_WIDTH,
      minY: r.minY - SIDEWALK_WIDTH,
      maxY: r.maxY + SIDEWALK_WIDTH,
    };
    const surface = block.use === 'landmark' ? (block.landmark ?? 'plaza') : block.use;
    const color = LOT_COLORS[surface];
    const lot = city.lots.find((l) => l.blockId === block.id);
    if (!lot) {
      slabs.push({ rect: outer, top: SIDEWALK_HEIGHT });
      surfaces.push({ rect: r, bottom: SIDEWALK_HEIGHT, top: BUILDING_BASE, color });
      return;
    }
    for (const rect of sidewalkRing(outer, r, lot.entrance))
      slabs.push({ rect, top: SIDEWALK_HEIGHT });
    surfaces.push({ rect: r, bottom: 0, top: CAR_PARK_TOP, color });
    // The driveway itself: a strip of car park surface through the sidewalk gap.
    surfaces.push({
      rect: drivewayRect(outer, r, lot.entrance),
      bottom: 0,
      top: CAR_PARK_TOP,
      color,
    });
  });

  const sidewalks = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial(), slabs.length);
  const lots = new THREE.InstancedMesh(
    box.clone(),
    new THREE.MeshLambertMaterial(),
    surfaces.length,
  );
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  slabs.forEach(({ rect, top }, i) => {
    sidewalks.setMatrixAt(i, boxMatrix(matrix, rect, 0, top));
    sidewalks.setColorAt(i, color.set(SIDEWALK_COLOR));
  });
  surfaces.forEach(({ rect, bottom, top, color: c }, i) => {
    lots.setMatrixAt(i, boxMatrix(matrix, rect, bottom, top));
    lots.setColorAt(i, color.set(c));
  });
  sidewalks.receiveShadow = true;
  lots.receiveShadow = true;
  const group = new THREE.Group();
  group.add(sidewalks, lots);
  return group;
}

/** Which side of the lot the driveway is on: the side nearest the entrance point. */
function drivewaySide(
  r: Rect,
  entrance: { x: number; y: number },
): 'minX' | 'maxX' | 'minY' | 'maxY' {
  const gaps = {
    minX: Math.abs(entrance.x - r.minX),
    maxX: Math.abs(entrance.x - r.maxX),
    minY: Math.abs(entrance.y - r.minY),
    maxY: Math.abs(entrance.y - r.maxY),
  };
  return (Object.keys(gaps) as Array<keyof typeof gaps>).reduce((a, b) =>
    gaps[a] <= gaps[b] ? a : b,
  );
}

/** The sidewalk round a car park as four strips, the driveway side split in two. */
function sidewalkRing(outer: Rect, r: Rect, entrance: { x: number; y: number }): Rect[] {
  const strips: Record<'minX' | 'maxX' | 'minY' | 'maxY', Rect> = {
    minY: { minX: outer.minX, maxX: outer.maxX, minY: outer.minY, maxY: r.minY },
    maxY: { minX: outer.minX, maxX: outer.maxX, minY: r.maxY, maxY: outer.maxY },
    minX: { minX: outer.minX, maxX: r.minX, minY: r.minY, maxY: r.maxY },
    maxX: { minX: r.maxX, maxX: outer.maxX, minY: r.minY, maxY: r.maxY },
  };
  const side = drivewaySide(r, entrance);
  const out = (Object.keys(strips) as Array<keyof typeof strips>)
    .filter((k) => k !== side)
    .map((k) => strips[k]);
  const strip = strips[side];
  const half = DRIVEWAY_WIDTH / 2;
  if (side === 'minY' || side === 'maxY') {
    out.push({ ...strip, maxX: entrance.x - half }, { ...strip, minX: entrance.x + half });
  } else {
    out.push({ ...strip, maxY: entrance.y - half }, { ...strip, minY: entrance.y + half });
  }
  return out.filter((q) => q.maxX - q.minX > 0.01 && q.maxY - q.minY > 0.01);
}

/** The gap in the sidewalk where the driveway crosses it. */
function drivewayRect(outer: Rect, r: Rect, entrance: { x: number; y: number }): Rect {
  const side = drivewaySide(r, entrance);
  const half = DRIVEWAY_WIDTH / 2;
  const across = { minX: entrance.x - half, maxX: entrance.x + half };
  const down = { minY: entrance.y - half, maxY: entrance.y + half };
  if (side === 'minY') return { ...across, minY: outer.minY, maxY: r.minY };
  if (side === 'maxY') return { ...across, minY: r.maxY, maxY: outer.maxY };
  if (side === 'minX') return { ...down, minX: outer.minX, maxX: r.minX };
  return { ...down, minX: r.maxX, maxX: outer.maxX };
}

/**
 * Buildings: walls with windows (see buildingMaterial), a slimmer upper tower on some
 * downtown buildings, pitched roofs on houses, and small boxes on flat roofs.
 */
function buildingMeshes(city: City): {
  group: THREE.Group;
  setNight(night: number): void;
  update(time: number): void;
} {
  const walls = createBuildingMaterial(BUILDING_BASE);
  const list = city.buildings;
  const towers = list.filter((b) => b.tower !== null);
  const houses = list.filter((b) => b.roof === 'gable');
  const units = list.flatMap((b) => b.roofUnits.map((r) => ({ rect: r, top: topOf(b) })));

  const box = new THREE.BoxGeometry(1, 1, 1);
  // Each building tells the wall shader its district's style (houses, shops, towers).
  const styled = (items: typeof list): THREE.BoxGeometry => {
    const geometry = box.clone();
    const styles = new Float32Array(Math.max(1, items.length));
    items.forEach((b, i) => (styles[i] = BUILDING_STYLE[b.district]));
    geometry.setAttribute('aStyle', new THREE.InstancedBufferAttribute(styles, 1));
    return geometry;
  };
  const main = new THREE.InstancedMesh(styled(list), walls.material, list.length);
  const upper = new THREE.InstancedMesh(styled(towers), walls.material, Math.max(1, towers.length));
  upper.count = towers.length;
  const roofBoxes = new THREE.InstancedMesh(
    box,
    new THREE.MeshLambertMaterial({ color: '#8d8f94' }),
    Math.max(1, units.length),
  );
  roofBoxes.count = units.length;
  const gables = new THREE.InstancedMesh(
    gableGeometry(),
    new THREE.MeshLambertMaterial({ flatShading: true }),
    Math.max(1, houses.length),
  );
  gables.count = houses.length;

  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const tint = (b: (typeof list)[number]) =>
    color.set(BUILDING_COLORS[b.district]).offsetHSL(0, 0, (b.shade - 0.5) * 0.12);
  list.forEach((b, i) => {
    main.setMatrixAt(i, boxMatrix(matrix, b.footprint, BUILDING_BASE, BUILDING_BASE + b.height));
    main.setColorAt(i, tint(b));
  });
  towers.forEach((b, i) => {
    const t = b.tower as NonNullable<typeof b.tower>;
    const base = BUILDING_BASE + b.height;
    upper.setMatrixAt(i, boxMatrix(matrix, t.footprint, base, base + t.height));
    upper.setColorAt(i, tint(b));
  });
  units.forEach(({ rect, top }, i) => {
    roofBoxes.setMatrixAt(i, boxMatrix(matrix, rect, top, top + 1.6 + ((i * 7) % 5) * 0.3));
  });
  houses.forEach((b, i) => {
    const f = b.footprint;
    const w = f.maxX - f.minX;
    const d = f.maxY - f.minY;
    const [x, , z] = toWorld({ x: (f.minX + f.maxX) / 2, y: (f.minY + f.maxY) / 2 });
    // The ridge runs along the longer side.
    const alongX = w >= d;
    matrix.compose(
      new THREE.Vector3(x, BUILDING_BASE + b.height, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), alongX ? 0 : Math.PI / 2),
      new THREE.Vector3(
        alongX ? w + 0.6 : d + 0.6,
        Math.min(w, d) * 0.35,
        alongX ? d + 0.6 : w + 0.6,
      ),
    );
    gables.setMatrixAt(i, matrix);
    gables.setColorAt(
      i,
      color.set(ROOF_COLORS[Math.floor(b.shade * ROOF_COLORS.length)] ?? '#8a6a4a'),
    );
  });

  const group = new THREE.Group();
  for (const mesh of [main, upper, roofBoxes, gables]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return {
    group,
    setNight: (night) => walls.setNight(night),
    update: (time) => walls.setTime(time),
  };
}

/** Height of the highest flat roof of a building (where roof units sit). */
function topOf(b: City['buildings'][number]): number {
  return BUILDING_BASE + b.height + (b.tower?.height ?? 0);
}

/** A unit triangular prism: 1 wide (x), 1 tall, 1 deep (z), ridge along x. */
function gableGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0, 1);
  shape.closePath();
  // Extrude the triangle along z, then turn it so the ridge runs along x.
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  geometry.translate(0, 0, -0.5);
  geometry.rotateY(Math.PI / 2);
  return geometry;
}

/** Colours of a ramp bridge's concrete: lit faces, the wall's cap, and the shaded underside. */
const RAMP_CONCRETE = '#b0ada4';
const RAMP_CAP = '#c8c5bb';
const RAMP_INNER = '#9c998f';
const RAMP_UNDERSIDE = '#4f5259';
/** The wall: a kerb at its foot, then a slimmer upper part with a flat cap (m). */
const WALL_KERB = 0.3;
const WALL_KERB_STEP = 0.12;
/** A pier must stand this far (m) from the edge of any other road, so no car hits it. */
const PIER_ROAD_GAP = 1.5;
/** Above this height (m) a ramp is over the traffic, not beside it: walls always stand. */
const WALL_ALWAYS_ABOVE = 2.5;
/** Where a wall is checked for other roads (m); runs shorter than this are left out. */
const WALL_STEP = 1;
/** Width of a solid edge line (m). */
const EDGE_LINE = 0.15;
/** The concrete barrier down the middle of the highway: half its width and its height. */
const BARRIER = { half: 0.3, top: 0.85 } as const;
const MIN_WALL_RUN = 4;

/**
 * The solid parts of every ramp bridge: a thick concrete deck, a low concrete wall
 * along both edges, and sturdy piers with a cap beam, standing only where they're
 * clear of every road underneath (a span simply reaches over the highway).
 * Where a ramp is still at road level beside other lanes (as it splits off the
 * highway, or near a junction), the wall is left out, so no car drives through it.
 * All in one mesh, one draw call.
 */
function rampBridges(city: City): THREE.Mesh {
  const solid = new SolidBuilder();
  const { edges, movements } = city.graph;
  const others = [
    ...edges.map((e) => ({ id: e.id, line: e.centerline, half: halfWidth(e.type) })),
    ...movements.map((m) => ({ id: -1, line: m.path, half: LANE_WIDTH / 2 + 0.3 })),
  ];
  for (const edge of edges) {
    if (!edge.elevated || edge.type !== 'ramp') continue;
    const line = densify(edge.centerline, WALL_STEP);
    const len = polylineLength(line);
    const lift = (d: number): number => liftAt(edge, d * (edge.length / len));
    const top = (d: number): number => lift(d) + Y.road;
    const half = halfWidth(edge.type);
    const outer = half + RAMP_DECK.ledge;
    // Only roads near this ramp can get in the way of its walls.
    const box = boundsOf(line, outer + 20);
    const near = others.filter((o) => o.id !== edge.id && o.line.some((p) => insideBounds(p, box)));

    // Where each side gets its low wall: everywhere except right beside another
    // road's lanes while the ramp is still low (as it splits off, or near a junction).
    const walls = [-1, 1].map((side) => {
      const wallAt = (d: number): boolean => {
        if (lift(d) >= WALL_ALWAYS_ABOVE) return true;
        const { pos, dir } = pointAlong(line, d);
        const p = add(pos, scale({ x: dir.y, y: -dir.x }, side * (outer - 0.2)));
        return near.every((o) => distanceToPolyline(p, o.line) > o.half + 0.4);
      };
      return runs(len, wallAt).filter(([from, to]) => to - from >= MIN_WALL_RUN);
    });
    walls.forEach((list, k) => {
      for (const [from, to] of list) {
        const side = k === 0 ? -1 : 1;
        lowWall(solid, slicePolyline(line, from, to), side, half, outer, (d) => top(d + from));
      }
    });

    // The deck's underside wherever it has left the ground, and its outer faces where
    // no wall carries them (a wall's outer face reaches down past the deck itself).
    const lifted = (d: number): boolean => lift(d) > 0.05;
    // Nothing reaches below the ground: a deck's underside just under the road surface
    // used to cast striped shadows up through it where the ramp starts to climb.
    const deckFace = (piece: Polyline, from: number, offset: number): void => {
      const h = (d: number): number => top(d + from);
      solid.wall(piece, offset, (d) => Math.max(0, h(d) - RAMP_DECK.depth), h, RAMP_CONCRETE);
    };
    const clearOfGround = (d: number): boolean => top(d) - RAMP_DECK.depth > 0.05;
    for (const [from, to] of runs(len, clearOfGround)) {
      const under = (d: number): number => top(d + from) - RAMP_DECK.depth;
      solid.ribbon(slicePolyline(line, from, to), -outer, outer, under, RAMP_UNDERSIDE);
    }
    walls.forEach((list, k) => {
      const bare = (d: number): boolean => lifted(d) && !list.some(([a, b]) => d >= a && d <= b);
      for (const [from, to] of runs(len, bare)) {
        deckFace(slicePolyline(line, from, to), from, (k === 0 ? -1 : 1) * outer);
      }
    });

    for (let d = PILLAR_SPACING; d < len - PILLAR_SPACING / 2; d += PILLAR_SPACING) {
      const under = top(d) - RAMP_DECK.depth;
      if (under < 1.2) continue;
      const { pos, dir } = pointAlong(line, d);
      // A pier is as wide as the deck; keep the whole of it clear of other roads.
      const clear = edges.every(
        (o) =>
          o.id === edge.id ||
          o.twin === edge.id ||
          distanceToPolyline(pos, o.centerline) > halfWidth(o.type) + outer + PIER_ROAD_GAP,
      );
      if (!clear) continue;
      const heading = Math.atan2(dir.y, dir.x);
      solid.box(pos, 0, under, 1.4, outer * 1.1, heading, RAMP_CONCRETE);
      // The cap beam the deck rests on, wider than the pier like a hammerhead.
      solid.box(pos, under - 0.8, under, 1.9, outer * 2 - 0.2, heading, RAMP_CONCRETE);
    }
  }
  medianBarrier(solid, city.highwayRing);
  // Walls on the left and right of a ramp face opposite ways; drawing both sides of
  // every face keeps them all lit the right way round.
  const mesh = solid.build(
    new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * A concrete barrier down the middle of the highway, all the way round: two faces and
 * a pale cap (kept simple: it runs for kilometres). The highway's lamps stand on it.
 */
function medianBarrier(solid: SolidBuilder, ring: Polyline): void {
  const { half, top } = BARRIER;
  for (const side of [-1, 1]) solid.wall(ring, side * half, Y.road, Y.road + top, RAMP_CONCRETE);
  solid.ribbon(ring, -half, half, Y.road + top, RAMP_CAP);
}

/**
 * A low concrete wall along one edge of a ramp bridge (side −1 left, +1 right): a
 * kerb at the road's edge, a slimmer wall above it with a pale cap, and an outer face
 * that carries on down as the side of the deck. Closed at both ends.
 */
function lowWall(
  solid: SolidBuilder,
  line: Polyline,
  side: number,
  half: number,
  outer: number,
  top: (d: number) => number,
): void {
  const kerbTop = (d: number): number => top(d) + WALL_KERB;
  const wallTop = (d: number): number => top(d) + RAMP_DECK.wall;
  const step = half + WALL_KERB_STEP;
  solid.wall(line, side * half, top, kerbTop, RAMP_INNER);
  solid.ribbon(line, side * half, side * step, kerbTop, RAMP_INNER);
  solid.wall(line, side * step, kerbTop, wallTop, RAMP_INNER);
  solid.ribbon(line, side * step, side * outer, wallTop, RAMP_CAP);
  // The outer face carries on down as the side of the deck.
  solid.wall(
    line,
    side * outer,
    (d) => Math.max(0, top(d) - RAMP_DECK.depth),
    wallTop,
    RAMP_CONCRETE,
  );
  // An end panel, so the wall isn't paper-thin seen end on.
  const len = polylineLength(line);
  for (const d of [0, len]) {
    const { pos, dir } = pointAlong(line, d);
    const across = (offset: number): Vec2 => add(pos, scale({ x: dir.y, y: -dir.x }, offset));
    const end = [across(side * half), across(side * outer)];
    solid.wall(end, 0, top(d), wallTop(d), RAMP_CONCRETE);
  }
}

/** The stretches of [0, len] (sampled every WALL_STEP m) where `keep` holds. */
function runs(len: number, keep: (d: number) => boolean): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start: number | null = null;
  for (let d = 0; d <= len; d += WALL_STEP) {
    if (keep(d)) start ??= d;
    else if (start !== null) {
      out.push([start, d - WALL_STEP]);
      start = null;
    }
  }
  if (start !== null) out.push([start, len]);
  return out.filter(([a, b]) => b > a);
}

function boundsOf(line: Polyline, margin: number): Rect {
  const xs = line.map((p) => p.x);
  const ys = line.map((p) => p.y);
  return {
    minX: Math.min(...xs) - margin,
    maxX: Math.max(...xs) + margin,
    minY: Math.min(...ys) - margin,
    maxY: Math.max(...ys) + margin,
  };
}

function insideBounds(p: Vec2, r: Rect): boolean {
  return p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;
}

/** Shortest distance from p to a polyline. */
function distanceToPolyline(p: Vec2, line: Polyline): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as Vec2;
    const b = line[i] as Vec2;
    const ab = sub(b, a);
    const len2 = ab.x * ab.x + ab.y * ab.y;
    const t =
      len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / len2)) : 0;
    best = Math.min(best, distance(p, add(a, scale(ab, t))));
  }
  return best;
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
