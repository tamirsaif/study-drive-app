import {
  offsetPolyline,
  polylineLength,
  slicePolyline,
  type Polyline,
  type Vec2,
} from '../geometry';
import { BRIDGE_HEIGHT } from './bridges';
import { CORNER_MARGIN, halfWidth, laneOffsets, PROFILES } from './profiles';
import type { NodeKind, RoadEdge, RoadGraph, RoadNode, RoadType } from './types';

/** Trim used at highway merge/diverge points, where the "intersection" is a long taper. */
const HIGHWAY_NODE_TRIM = 12;

/**
 * Collects nodes and roads with their full (untrimmed) shapes, then `finish()` trims
 * every edge back from its nodes and builds the lane centerlines.
 * Splitting it this way means each road only needs to know its own shape; how far to
 * trim depends on everything else that meets at the node.
 */
export class GraphBuilder {
  readonly nodes: RoadNode[] = [];
  readonly edges: RoadEdge[] = [];
  private readonly rawLines: Polyline[] = [];

  addNode(pos: Vec2, kind: NodeKind): number {
    const id = this.nodes.length;
    this.nodes.push({ id, pos, kind, inEdges: [], outEdges: [] });
    return id;
  }

  /**
   * Adds a road from node a to node b along `line`. Two-way types get a twin edge
   * running the reverse way; ramps are one-way.
   */
  addRoad(
    a: number,
    b: number,
    line: Polyline,
    type: RoadType,
    elevated = false,
    peak = BRIDGE_HEIGHT,
  ): number {
    const forward = this.addEdge(a, b, line, type, elevated, peak);
    if (!PROFILES[type].oneWay && type !== 'highway') {
      const backward = this.addEdge(b, a, line.slice().reverse(), type, elevated, peak);
      this.edge(forward).twin = backward;
      this.edge(backward).twin = forward;
    }
    return forward;
  }

  /** A single one-way edge (used for each side of the highway). */
  addEdge(
    a: number,
    b: number,
    line: Polyline,
    type: RoadType,
    elevated = false,
    peak = BRIDGE_HEIGHT,
  ): number {
    const id = this.edges.length;
    const profile = PROFILES[type];
    this.edges.push({
      id,
      from: a,
      to: b,
      twin: null,
      type,
      speedLimit: profile.speedLimit,
      lanes: profile.lanes,
      laneOffsets: laneOffsets(type),
      centerline: line,
      laneCenterlines: [],
      length: 0,
      elevated,
      peak: elevated ? peak : 0,
      flatStart: 0,
      flatEnd: 0,
      movements: [],
    });
    this.rawLines.push(line);
    this.node(a).outEdges.push(id);
    this.node(b).inEdges.push(id);
    return id;
  }

  node(id: number): RoadNode {
    const n = this.nodes[id];
    if (!n) throw new Error(`No node ${id}`);
    return n;
  }

  edge(id: number): RoadEdge {
    const e = this.edges[id];
    if (!e) throw new Error(`No edge ${id}`);
    return e;
  }

  /** Trims each edge back from both of its nodes and builds its lanes. */
  finish(): RoadGraph {
    const trims = this.nodes.map((n) => this.trimAt(n));
    for (const edge of this.edges) {
      const raw = this.rawLines[edge.id] as Polyline;
      const total = polylineLength(raw);
      const start = trims[edge.from] as number;
      const end = total - (trims[edge.to] as number);
      if (end - start < 5) throw new Error(`Edge ${edge.id} is too short after trimming`);
      edge.centerline = slicePolyline(raw, start, end);
      edge.laneCenterlines = edge.laneOffsets.map((o) => offsetPolyline(edge.centerline, o));
      edge.length = polylineLength(edge.laneCenterlines[0] as Polyline);
    }
    return { nodes: this.nodes, edges: this.edges, movements: [] };
  }

  /**
   * How far roads stop short of a node: wide enough to clear the widest road that
   * meets there, plus a margin so right turns get a calm radius.
   */
  private trimAt(node: RoadNode): number {
    if (node.kind === 'merge' || node.kind === 'diverge') return HIGHWAY_NODE_TRIM;
    let widest = 0;
    for (const id of [...node.inEdges, ...node.outEdges]) {
      widest = Math.max(widest, halfWidth(this.edge(id).type));
    }
    return widest + CORNER_MARGIN;
  }
}
