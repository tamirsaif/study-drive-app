import {
  add,
  at,
  cross,
  distance,
  dot,
  headingOf,
  normalize,
  pointAlong,
  rightOf,
  scale,
  sub,
  type Vec2,
} from '../../geometry';
import { bridgeHeight } from '../../roads/bridges';
import type { Interchange } from '../../roads/highway';
import { halfWidth, LANE_WIDTH, PROFILES } from '../../roads/profiles';
import type { RoadEdge, RoadGraph } from '../../roads/types';
import type { CityConfig } from '../config';
import type { Landmark, LandmarkKind } from '../landmarks';
import type { StreetLayout } from '../layout';

/**
 * Road signs: big green signs over the highway before each exit, speed limits, blue
 * signs pointing to the landmarks, and a street-name sign at every crossing. The sim
 * decides where each one stands and what it says; the renderer draws it.
 */

export type SignKind =
  /** Over the highway, on a beam across the lanes. */
  | 'gantry'
  /** A blue direction sign on a post. */
  | 'guide'
  /** A round speed-limit sign. */
  | 'speed'
  /** Two crossed street-name blades on a pole at a corner. */
  | 'street';

export interface RoadSign {
  kind: SignKind;
  /** Foot of the post; for a gantry, the middle of the beam (over the lanes). */
  pos: Vec2;
  /** The way the sign faces, toward the drivers who read it (radians). */
  heading: number;
  /** Lines of text. A street sign lists the east–west street, then the north–south one. */
  lines: string[];
  /** Gantries: the width of road the beam crosses (m). Otherwise 0. */
  span: number;
  /** Height of the ground under it (m): above 0 only on a bridge. */
  base: number;
}

const TREES = [
  'Alder', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Grove', 'Hazel', 'Ivy', 'Juniper',
  'Kestrel', 'Laurel', 'Maple', 'Nutmeg', 'Olive', 'Pine', 'Quince', 'Rowan', 'Spruce', 'Tamarind',
]; // prettier-ignore

const LANDMARK_NAMES: Record<LandmarkKind, string> = {
  plaza: 'Plaza',
  tower: 'City Tower',
  stadium: 'Stadium',
  pond: 'Pond Park',
  wheel: 'Ferris Wheel',
};

/** The exit sign stands this far before the ramp leaves the highway (m). */
const EXIT_SIGN_LEAD = 140;
/** A landmark is signed from crossings this far away (m). */
const GUIDE_MIN = 120;
const GUIDE_MAX = 420;
const GUIDES_PER_PLACE = 2;

/** Name of the north–south street on grid line i. The middle one is the boulevard. */
export function avenueName(i: number, cols: number): string {
  if (i === Math.round(cols / 2)) return 'Skyline Blvd';
  const n = i + 1;
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${tail} Ave`;
}

/** Name of the east–west street on grid line j: the river and ocean roads at the ends. */
export function streetName(j: number, rows: number): string {
  if (j === 0) return 'River Rd';
  if (j === rows) return 'Ocean Dr';
  return `${TREES[(j - 1) % TREES.length] ?? 'Park'} St`;
}

export interface Place {
  name: string;
  pos: Vec2;
}

export function buildRoadSigns(
  graph: RoadGraph,
  layout: StreetLayout,
  config: CityConfig,
  interchanges: readonly Interchange[],
  landmarks: readonly Landmark[],
  extraPlaces: readonly Place[],
): RoadSign[] {
  const places = [
    ...landmarks.map((l) => ({ name: LANDMARK_NAMES[l.kind], pos: l.center })),
    ...extraPlaces,
  ];
  return [
    ...highwaySigns(graph, layout, config, interchanges),
    ...guideSigns(graph, places),
    ...streetSigns(graph, layout),
  ];
}

/** An exit sign before every ramp off the highway, and speed limits after joining. */
function highwaySigns(
  graph: RoadGraph,
  layout: StreetLayout,
  config: CityConfig,
  interchanges: readonly Interchange[],
): RoadSign[] {
  const signs: RoadSign[] = [];
  const lanes = PROFILES.highway.lanes * LANE_WIDTH;
  const middle = PROFILES.highway.medianHalf + lanes / 2;
  for (const node of graph.nodes) {
    if (node.kind === 'diverge') {
      const highway = edgesOf(graph, node.inEdges).find((e) => e.type === 'highway');
      const ramp = edgesOf(graph, node.outEdges).find((e) => e.type === 'ramp');
      const exit = interchanges.find((i) => i.rampJunction === ramp?.to);
      if (!highway || !exit) continue;
      const s = Math.max(highway.length * 0.3, highway.length - EXIT_SIGN_LEAD);
      const { pos, dir } = pointAlong(highway.centerline, s);
      signs.push({
        kind: 'gantry',
        pos: add(pos, scale(rightOf(dir), middle)),
        heading: headingOf(scale(dir, -1)),
        lines: [exitName(exit, layout, config, graph), 'Exit'],
        span: lanes + 3,
        base: 0,
      });
    }
    if (node.kind === 'merge') {
      const highway = edgesOf(graph, node.outEdges).find((e) => e.type === 'highway');
      if (highway && highway.length > 120) signs.push(speedSign(highway, 60));
    }
    if (node.kind === 'rampJunction') {
      // Coming off the highway toward the city: back to city speeds.
      const toCity = edgesOf(graph, node.outEdges).find((e) => e.type === 'arterial');
      if (toCity) signs.push(speedSign(toCity, toCity.length * 0.3));
    }
  }
  return signs;
}

function speedSign(edge: RoadEdge, s: number): RoadSign {
  const { pos, dir } = pointAlong(edge.centerline, s);
  return {
    kind: 'speed',
    pos: add(pos, scale(rightOf(dir), halfWidth(edge.type) + 1)),
    heading: headingOf(scale(dir, -1)),
    lines: [String(Math.round(edge.speedLimit * 3.6))],
    span: 0,
    base: edge.elevated ? bridgeHeight(s, edge.length, edge.peak) : 0,
  };
}

/** What an exit is called: the city's own name for it, or the street it leads to. */
function exitName(
  exit: Interchange,
  layout: StreetLayout,
  config: CityConfig,
  graph: RoadGraph,
): string {
  const pos = at(graph.nodes, exit.cityNode).pos;
  const upDown = exit.side === 'north' || exit.side === 'south';
  const line = upDown ? nearestIndex(layout.xs, pos.x) : nearestIndex(layout.ys, pos.y);
  const named = config.exitNames?.[`${exit.side}:${line}`];
  return named ?? (upDown ? avenueName(line, layout.cols) : streetName(line, layout.rows));
}

/**
 * Blue signs pointing to each place, on the main streets that lead toward it. For each
 * place, the two nearest stretches of arterial that head its way get a sign with an
 * arrow (ahead, left or right).
 */
function guideSigns(graph: RoadGraph, places: readonly Place[]): RoadSign[] {
  const signs: RoadSign[] = [];
  const used = new Set<number>();
  const streets = graph.edges.filter(
    (e) =>
      e.type === 'arterial' &&
      e.length > 50 &&
      at(graph.nodes, e.to).kind === 'intersection' &&
      at(graph.nodes, e.from).kind !== 'rampJunction',
  );
  for (const place of places) {
    const leading = streets
      .map((edge) => {
        const end = at(edge.centerline, edge.centerline.length - 1);
        const dir = pointAlong(edge.centerline, edge.length).dir;
        const to = sub(place.pos, end);
        return { edge, dir, to, far: distance(place.pos, end) };
      })
      .filter(({ dir, to, far }) => far > GUIDE_MIN && far < GUIDE_MAX && dot(dir, to) > 0.2 * far)
      .sort((a, b) => a.far - b.far || a.edge.id - b.edge.id);
    let placed = 0;
    for (const { edge, dir, to, far } of leading) {
      if (placed >= GUIDES_PER_PLACE || used.has(edge.id)) continue;
      const side = cross(dir, normalize(to));
      const arrow = side > 0.35 ? '←' : side < -0.35 ? '→' : '↑';
      const { pos } = pointAlong(edge.centerline, edge.length * 0.45);
      signs.push({
        kind: 'guide',
        pos: add(pos, scale(rightOf(dir), halfWidth(edge.type) + 0.9)),
        heading: headingOf(scale(dir, -1)),
        lines: [`${arrow} ${place.name}`, `${Math.round(far / 50) * 50} m`],
        span: 0,
        base: 0,
      });
      used.add(edge.id);
      placed++;
    }
  }
  return signs;
}

/** A pole with both street names at one corner of every crossing in the grid. */
function streetSigns(graph: RoadGraph, layout: StreetLayout): RoadSign[] {
  const signs: RoadSign[] = [];
  for (const node of graph.nodes) {
    if (node.kind !== 'intersection') continue;
    const i = nearestIndex(layout.xs, node.pos.x);
    const j = nearestIndex(layout.ys, node.pos.y);
    if (distance(node.pos, { x: at(layout.xs, i), y: at(layout.ys, j) }) > 0.01) continue;
    // The corner toward the inside of the grid, so it always stands on a sidewalk.
    const sx = i < layout.cols ? 1 : -1;
    const sy = j < layout.rows ? 1 : -1;
    signs.push({
      kind: 'street',
      pos: {
        x: node.pos.x + sx * (halfWidth(at(layout.verticalLines, i)) + 0.8),
        y: node.pos.y + sy * (halfWidth(at(layout.horizontalLines, j)) + 0.8),
      },
      heading: 0,
      lines: [streetName(j, layout.rows), avenueName(i, layout.cols)],
      span: 0,
      base: 0,
    });
  }
  return signs;
}

const edgesOf = (graph: RoadGraph, ids: readonly number[]): RoadEdge[] =>
  ids.map((id) => at(graph.edges, id));

function nearestIndex(values: readonly number[], v: number): number {
  let best = 0;
  values.forEach((x, k) => {
    if (Math.abs(x - v) < Math.abs(at(values, best) - v)) best = k;
  });
  return best;
}
