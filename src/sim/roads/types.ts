import type { Polyline, Vec2 } from '../geometry';

/**
 * The road graph: what the car (and later the route planner and traffic) drives on.
 *
 * Every two-way street is stored as two one-way edges ("twins"). Each direction then
 * owns its own lanes and shape, routing works on a plain directed graph, and the
 * no-U-turn rule becomes "never continue onto your own twin".
 */

export type RoadType = 'local' | 'arterial' | 'highway' | 'ramp';

export type NodeKind =
  | 'intersection' // three or more streets meet
  | 'bend' // only two streets meet (a corner, or a straight join left by a merged block)
  | 'rampJunction' // where an arterial meets highway ramps
  | 'merge' // an entry ramp joins the highway
  | 'diverge'; // an exit ramp leaves the highway

export type TurnKind = 'straight' | 'left' | 'right';

export interface RoadNode {
  id: number;
  pos: Vec2;
  kind: NodeKind;
  inEdges: number[];
  outEdges: number[];
}

export interface RoadEdge {
  id: number;
  from: number;
  to: number;
  /** The opposite direction of the same street, or null for one-way roads. */
  twin: number | null;
  type: RoadType;
  /** Meters per second. */
  speedLimit: number;
  /** Lanes in this direction. */
  lanes: number;
  /** Sideways distance of each lane centre from `centerline`, positive to the right. */
  laneOffsets: number[];
  /**
   * The road's middle line in this direction of travel, trimmed so it stops at the
   * edge of each intersection. The turn curves fill the space inside.
   */
  centerline: Polyline;
  /** One polyline per lane. Index 0 is the curb lane (we drive on the right). */
  laneCenterlines: Polyline[];
  /** Meters, measured along lane 0. Route distance = edge lengths + movement lengths. */
  length: number;
  /** Drawn as a bridge (ramps that cross the other side of the highway). */
  elevated: boolean;
  /** Height of the bridge in the middle (m); 0 on flat roads. See bridgeHeight. */
  peak: number;
  /** Flat road (m) at each end of a bridge before it starts to climb. See liftAt. */
  flatStart: number;
  flatEnd: number;
  /** Ids of the movements that start at the end of this edge. */
  movements: number[];
}

/** One allowed way through a node: from a lane of one edge to a lane of another. */
export interface Movement {
  id: number;
  node: number;
  fromEdge: number;
  fromLane: number;
  toEdge: number;
  toLane: number;
  turn: TurnKind;
  /** Cubic Bezier control points. Kept so later phases can get exact tangents. */
  curve: [Vec2, Vec2, Vec2, Vec2];
  /** The curve sampled into short straight pieces. */
  path: Polyline;
  length: number;
}

export interface RoadGraph {
  nodes: RoadNode[];
  edges: RoadEdge[];
  movements: Movement[];
}

export interface ParkingSpot {
  id: number;
  kind: 'curb' | 'lot';
  /** The edge you drive along to reach the spot (for a lot, the edge with its entrance). */
  edgeId: number;
  /**
   * Meters along that edge (lane 0): for a curb spot, where the spot is (the car
   * leaves the lane PULL_LENGTH before it); for a lot spot, where the turn into the
   * driveway starts.
   */
  offset: number;
  pos: Vec2;
  /** Direction the parked car faces, in radians (0 = east, PI/2 = north). */
  heading: number;
  lotId: number | null;
  /**
   * Lot spots only: the corners of the drive from the street lane to the spot (into
   * the driveway, along the front aisle, down a row's aisle, into the spot). The
   * route rounds them into curves. null for curb spots.
   */
  approach: Vec2[] | null;
}

export interface ParkingLot {
  id: number;
  blockId: number;
  edgeId: number;
  offset: number;
  /** Where the driveway meets the lot. */
  entrance: Vec2;
  spots: number[];
  /** The driving aisles, as centre lines (for drawing the painted arrows and lines). */
  aisles: Array<[Vec2, Vec2]>;
}
