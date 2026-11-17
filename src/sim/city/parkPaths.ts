import {
  add,
  at,
  distance,
  normalize,
  polylineLength,
  rectCenter,
  rightOf,
  sampleCubicBezier,
  scale,
  sub,
  type Polyline,
  type Rect,
  type Vec2,
} from '../geometry';
import type { Block } from './districts';
import type { Landmark } from './landmarks';

/**
 * Footpaths through the green and open spaces: parks, the pond park, the Ferris wheel's
 * park and the fountain plazas. Each one gets a loop round its middle (round the pond,
 * the wheel or the fountain where there is one), paths in from the middle of each side
 * of the block, and in a big plain park an S-shaped path across. Lamps and benches line
 * the loop.
 *
 * The paths are a small graph: nodes where paths meet or reach the sidewalk, and edges
 * (polylines) between them. People walk it (src/sim/pedestrians/walkers.ts), trees and
 * stands keep off it, and src/render/parkPaths.ts draws it.
 *
 * Sides use the sidewalk network's numbering: 0 bottom, 1 right, 2 top, 3 left, going
 * anticlockwise round the block, with t measured from each side's first corner.
 */

export type ParkKind = 'park' | 'pond' | 'wheel' | 'plaza';

export interface PathNode {
  pos: Vec2;
  /** Edges that meet here. */
  edges: number[];
  /** Where the path reaches the sidewalk, or null for a junction inside the park. */
  entrance: { side: number; t: number } | null;
}

export interface PathEdge {
  a: number;
  b: number;
  /** From node a to node b. */
  points: Polyline;
  length: number;
  /** Part of the loop round the middle (lamps and benches go along it). */
  loop: boolean;
}

export interface ParkFixture {
  pos: Vec2;
  /** Lamps: the way the arm points. Benches: the way someone sitting faces. */
  heading: number;
}

export interface Park {
  blockId: number;
  kind: ParkKind;
  lot: Rect;
  /** What people stop to look at: the fountain, pond or wheel, or the park's middle. */
  focus: Vec2;
  /** Path width (m). */
  width: number;
  nodes: PathNode[];
  edges: PathEdge[];
  /** Total length of all paths (m). */
  length: number;
  lamps: ParkFixture[];
  benches: ParkFixture[];
}

export const PATH_WIDTH: Record<ParkKind, number> = {
  park: 2.6,
  pond: 2.6,
  wheel: 3.2,
  plaza: 2.8,
};

/** Paths keep this far in from the edge of the lot, beside the sidewalk (m). */
const EDGE_MARGIN = 4.5;
/** A plain park's loop sits this far into the lot, as a share of its short half-width. */
const PARK_LOOP_INSET = 0.42;
/** Gap between the loop and the pond's water, the wheel's frame, the fountain's basin (m). */
const POND_GAP = 3.5;
const WHEEL_GAP = 7;
const FOUNTAIN_GAP = 2.0;
/** Sides longer than this get two ways in instead of one (m). */
const TWO_ENTRANCES = 110;
/** Plain parks at least this wide (short side, m) get a path across the middle. */
const CROSS_PATH_MIN = 55;
/** Points along curved paths about this far apart (m). */
const SAMPLE = 2;
/** Lamps and benches along the loop, this far apart (m), clear of junctions. */
const LAMP_SPACING = 24;
const BENCH_SPACING = 30;
const FIXTURE_JUNCTION_GAP = 5;

/** Lays out the paths of every park-like block. */
export function layParkPaths(blocks: readonly Block[], landmarks: readonly Landmark[]): Park[] {
  const parks: Park[] = [];
  for (const block of blocks) {
    const landmark = landmarks.find((l) => l.blockId === block.id);
    const kind = kindOf(block, landmark);
    if (!kind) continue;
    const park = layPark(block, kind, landmark);
    if (park) parks.push(park);
  }
  return parks;
}

function kindOf(block: Block, landmark: Landmark | undefined): ParkKind | null {
  if (block.use === 'park') return 'park';
  if (landmark?.kind === 'pond') return 'pond';
  if (landmark?.kind === 'wheel') return 'wheel';
  if (landmark?.kind === 'plaza') return 'plaza';
  return null;
}

function layPark(block: Block, kind: ParkKind, landmark: Landmark | undefined): Park | null {
  const lot = block.lot;
  const center = landmark?.center ?? rectCenter(lot);
  const halfW = (lot.maxX - lot.minX) / 2;
  const halfH = (lot.maxY - lot.minY) / 2;
  const room = { x: halfW - EDGE_MARGIN, y: halfH - EDGE_MARGIN };
  if (room.x < 4 || room.y < 4) return null;

  const loop = loopShape(kind, landmark, halfW, halfH, room);
  if (!loop) return null;
  const ring = loop.map((p) => add(center, p));

  const nodes: PathNode[] = [];
  const edges: PathEdge[] = [];
  const addNode = (pos: Vec2, entrance: PathNode['entrance']): number => {
    nodes.push({ pos, edges: [], entrance });
    return nodes.length - 1;
  };
  const addEdge = (a: number, b: number, points: Polyline, isLoop: boolean): void => {
    const length = polylineLength(points);
    if (length < 0.5) return;
    edges.push({ a, b, points, length, loop: isLoop });
    nodes[a]?.edges.push(edges.length - 1);
    nodes[b]?.edges.push(edges.length - 1);
  };

  // The ways in: the middle of each side, or two per side on a long one.
  const spokes: Array<{ entrance: number; hit: Vec2; s: number; side: number }> = [];
  sidesOf(lot).forEach((side, k) => {
    const ts =
      side.length > TWO_ENTRANCES ? [side.length * 0.3, side.length * 0.7] : [side.length / 2];
    for (const t of ts) {
      const gate = add(side.start, scale(side.dir, t));
      const inward = scale(side.normal, -1);
      const hit = rayHitLoop(ring, gate, inward);
      if (!hit) continue;
      const entrance = addNode(gate, { side: k, t });
      spokes.push({ entrance, hit: hit.pos, s: hit.s, side: k });
    }
  });
  if (spokes.length === 0) return null;

  // Split the loop at the junctions, so each piece between two of them is an edge.
  const loopLength = polylineLength([...ring, ring[0] as Vec2]);
  const order = spokes.map((sp, i) => ({ s: sp.s, spoke: i })).sort((a, b) => a.s - b.s);
  const junctionNode = order.map(({ spoke }) => addNode(at(spokes, spoke).hit, null));
  order.forEach(({ spoke }, i) => {
    const sp = at(spokes, spoke);
    addEdge(sp.entrance, at(junctionNode, i), [at(nodes, sp.entrance).pos, sp.hit], false);
  });
  const closed = [...ring, ring[0] as Vec2];
  for (let i = 0; i < order.length; i++) {
    const s0 = at(order, i).s;
    const s1 = i + 1 < order.length ? at(order, i + 1).s : at(order, 0).s + loopLength;
    const piece = sliceLoop(closed, loopLength, s0, s1);
    addEdge(at(junctionNode, i), at(junctionNode, (i + 1) % order.length), piece, true);
  }

  // A big plain park: an S-shaped path across the middle, between the two short sides.
  if (kind === 'park' && Math.min(halfW, halfH) * 2 >= CROSS_PATH_MIN) {
    const alongX = halfW >= halfH;
    const ends = order
      .map((o, i) => ({ side: at(spokes, o.spoke).side, node: at(junctionNode, i) }))
      .filter((e) => (alongX ? e.side === 1 || e.side === 3 : e.side === 0 || e.side === 2));
    const a = ends.find((e) => e.side === (alongX ? 3 : 0));
    const b = ends.find((e) => e.side === (alongX ? 1 : 2));
    if (a && b) {
      const pa = at(nodes, a.node).pos;
      const pb = at(nodes, b.node).pos;
      const across = sub(pb, pa);
      const side = scale(rightOf(normalize(across)), Math.min(halfW, halfH) * 0.28);
      const curve = sampleCubicBezier(
        [pa, add(add(pa, scale(across, 0.35)), side), sub(sub(pb, scale(across, 0.35)), side), pb],
        Math.max(6, Math.round(distance(pa, pb) / SAMPLE)),
      );
      addEdge(a.node, b.node, curve, false);
    }
  }

  const width = PATH_WIDTH[kind];
  const lamps: ParkFixture[] = [];
  const benches: ParkFixture[] = [];
  const junctionPoints = nodes.filter((n) => n.entrance === null).map((n) => n.pos);
  // Lamps stand just outside the loop, benches just inside it facing the path.
  if (kind === 'plaza' && landmark) {
    // Round a fountain: a ring of eight lamps, between the ways in and the benches.
    const r = landmark.size.x / 2 + FOUNTAIN_GAP + width / 2 + 1.6;
    for (let k = 0; k < 8; k++) {
      const a = Math.PI / 8 + (k * Math.PI) / 4;
      const out = { x: Math.cos(a), y: Math.sin(a) };
      lamps.push({ pos: add(center, scale(out, r)), heading: a + Math.PI });
    }
  } else {
    placeAlong(closed, LAMP_SPACING, LAMP_SPACING / 2, (pos, dir) => {
      if (junctionPoints.some((j) => distance(j, pos) < FIXTURE_JUNCTION_GAP)) return;
      const out = rightOf(dir); // the loop runs anticlockwise, so right is outward
      lamps.push({
        pos: add(pos, scale(out, width / 2 + 0.6)),
        heading: Math.atan2(-out.y, -out.x),
      });
    });
  }
  // The wheel's park keeps its loop clear; a plaza already has benches by the fountain.
  if (kind === 'park' || kind === 'pond') {
    placeAlong(closed, BENCH_SPACING, BENCH_SPACING / 4, (pos, dir) => {
      if (junctionPoints.some((j) => distance(j, pos) < FIXTURE_JUNCTION_GAP)) return;
      if (lamps.some((l) => distance(l.pos, pos) < 4)) return;
      // On the inside of the loop, facing the path (and the park beyond it).
      const out = rightOf(dir);
      benches.push({
        pos: sub(pos, scale(out, width / 2 + 0.7)),
        heading: Math.atan2(out.y, out.x),
      });
    });
  }

  return {
    blockId: block.id,
    kind,
    lot,
    focus: center,
    width,
    nodes,
    edges,
    length: edges.reduce((sum, e) => sum + e.length, 0),
    lamps,
    benches,
  };
}

/**
 * The loop round the middle, relative to the centre, anticlockwise: a rounded
 * rectangle in a park and round the wheel, an ellipse round the pond, a circle round
 * the fountain.
 */
function loopShape(
  kind: ParkKind,
  landmark: Landmark | undefined,
  halfW: number,
  halfH: number,
  room: Vec2,
): Polyline | null {
  const fit = (hx: number, hy: number): Vec2 => ({
    x: Math.min(hx, room.x),
    y: Math.min(hy, room.y),
  });
  switch (kind) {
    case 'park': {
      const inset = Math.min(halfW, halfH) * PARK_LOOP_INSET;
      const h = fit(halfW - inset, halfH - inset);
      return roundedRect(h.x, h.y, Math.min(h.x, h.y) * 0.6);
    }
    case 'pond': {
      if (!landmark) return null;
      const [sx, sy] =
        landmark.heading === 0
          ? [landmark.size.x, landmark.size.y]
          : [landmark.size.y, landmark.size.x];
      const h = fit(
        sx / 2 + POND_GAP + PATH_WIDTH.pond / 2,
        sy / 2 + POND_GAP + PATH_WIDTH.pond / 2,
      );
      return ellipse(h.x, h.y);
    }
    case 'wheel': {
      if (!landmark) return null;
      const [sx, sy] =
        landmark.heading === 0
          ? [landmark.size.x, landmark.size.y]
          : [landmark.size.y, landmark.size.x];
      const h = fit(sx / 2 + WHEEL_GAP, sy / 2 + WHEEL_GAP);
      return roundedRect(h.x, h.y, Math.min(h.x, h.y) * 0.7);
    }
    case 'plaza': {
      if (!landmark) return null;
      const r = Math.min(landmark.size.x / 2 + FOUNTAIN_GAP, room.x, room.y);
      return ellipse(r, r);
    }
  }
}

function ellipse(rx: number, ry: number): Polyline {
  const n = Math.max(24, Math.round((Math.PI * (rx + ry)) / SAMPLE));
  const points: Polyline = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    points.push({ x: Math.cos(a) * rx, y: Math.sin(a) * ry });
  }
  return points;
}

/** A rectangle with round corners, anticlockwise from the middle of its right side. */
function roundedRect(hx: number, hy: number, r: number): Polyline {
  const points: Polyline = [];
  const corners: Array<[number, number, number]> = [
    [hx - r, hy - r, 0],
    [-(hx - r), hy - r, Math.PI / 2],
    [-(hx - r), -(hy - r), Math.PI],
    [hx - r, -(hy - r), (3 * Math.PI) / 2],
  ];
  const arcSteps = Math.max(4, Math.round((r * Math.PI) / 2 / SAMPLE));
  points.push({ x: hx, y: 0 });
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= arcSteps; i++) {
      const a = a0 + (i / arcSteps) * (Math.PI / 2);
      points.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
  }
  // Long straight runs get points along them too, so junctions can split them anywhere.
  return densify(points);
}

function densify(loop: Polyline): Polyline {
  const out: Polyline = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i] as Vec2;
    const b = loop[(i + 1) % loop.length] as Vec2;
    const steps = Math.max(1, Math.ceil(distance(a, b) / SAMPLE));
    for (let k = 0; k < steps; k++)
      out.push({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps });
  }
  return out;
}

/** Where a ray first meets the closed loop: the point and its distance along the loop. */
function rayHitLoop(loop: Polyline, from: Vec2, dir: Vec2): { pos: Vec2; s: number } | null {
  let best: { pos: Vec2; s: number; ray: number } | null = null;
  let s = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i] as Vec2;
    const b = loop[(i + 1) % loop.length] as Vec2;
    const seg = sub(b, a);
    const len = Math.hypot(seg.x, seg.y);
    const denom = dir.x * seg.y - dir.y * seg.x;
    if (Math.abs(denom) > 1e-9) {
      const d = sub(a, from);
      const ray = (d.x * seg.y - d.y * seg.x) / denom;
      const u = (d.x * dir.y - d.y * dir.x) / denom;
      if (ray > 0 && u >= 0 && u <= 1 && (!best || ray < best.ray)) {
        best = { pos: add(a, scale(seg, u)), s: s + u * len, ray };
      }
    }
    s += len;
  }
  return best ? { pos: best.pos, s: best.s } : null;
}

/** The piece of a closed loop from s0 to s1 (s1 may pass the start and wrap round). */
function sliceLoop(closed: Polyline, total: number, s0: number, s1: number): Polyline {
  const out: Polyline = [pointAt(closed, s0 % total)];
  let s = 0;
  for (let lap = 0; lap < 2; lap++) {
    for (let i = 0; i + 1 < closed.length; i++) {
      const a = closed[i] as Vec2;
      const b = closed[i + 1] as Vec2;
      const len = distance(a, b);
      if (s + len > s0 && s + len < s1) out.push(b);
      s += len;
    }
  }
  out.push(pointAt(closed, s1 % total));
  return out.filter((p, i) => i === 0 || distance(p, out[i - 1] as Vec2) > 1e-6);
}

function pointAt(line: Polyline, s: number): Vec2 {
  let left = s;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i] as Vec2;
    const b = line[i + 1] as Vec2;
    const len = distance(a, b);
    if (left <= len) return len > 0 ? add(a, scale(sub(b, a), left / len)) : a;
    left -= len;
  }
  return line[line.length - 1] as Vec2;
}

/** Calls `put` every `spacing` meters along a line, with the line's direction there. */
function placeAlong(
  line: Polyline,
  spacing: number,
  first: number,
  put: (pos: Vec2, dir: Vec2) => void,
): void {
  const total = polylineLength(line);
  for (let s = first; s < total - spacing / 3; s += spacing) {
    const p = pointAt(line, s);
    const q = pointAt(line, Math.min(total, s + 0.5));
    const dir = normalize(sub(q, p));
    put(p, dir);
  }
}

interface LotSide {
  start: Vec2;
  dir: Vec2;
  length: number;
  normal: Vec2;
}

/** The lot's sides in the sidewalk network's order (see pedestrians/network.ts). */
function sidesOf(lot: Rect): LotSide[] {
  const w = lot.maxX - lot.minX;
  const h = lot.maxY - lot.minY;
  return [
    {
      start: { x: lot.minX, y: lot.minY },
      dir: { x: 1, y: 0 },
      length: w,
      normal: { x: 0, y: -1 },
    },
    { start: { x: lot.maxX, y: lot.minY }, dir: { x: 0, y: 1 }, length: h, normal: { x: 1, y: 0 } },
    {
      start: { x: lot.maxX, y: lot.maxY },
      dir: { x: -1, y: 0 },
      length: w,
      normal: { x: 0, y: 1 },
    },
    {
      start: { x: lot.minX, y: lot.maxY },
      dir: { x: 0, y: -1 },
      length: h,
      normal: { x: -1, y: 0 },
    },
  ];
}

/** Distance from p to the nearest path in the park (m). */
export function distanceToPaths(park: Park, p: Vec2): number {
  let best = Infinity;
  for (const e of park.edges) {
    for (let i = 0; i + 1 < e.points.length; i++) {
      best = Math.min(best, segmentDistance(p, e.points[i] as Vec2, e.points[i + 1] as Vec2));
    }
  }
  return best;
}

function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const len2 = ab.x * ab.x + ab.y * ab.y;
  const k =
    len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / len2)) : 0;
  return distance(p, add(a, scale(ab, k)));
}
