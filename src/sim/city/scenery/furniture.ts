import {
  add,
  at,
  distance,
  headingOf,
  pointAlong,
  polylineLength,
  rightOf,
  scale,
  type Polyline,
  type Rect,
  type Vec2,
} from '../../geometry';
import { SIDEWALK_WIDTH } from '../../roads/profiles';
import type { RoadGraph } from '../../roads/types';
import type { Rng } from '../../rng';
import type { Block } from '../districts';
import type { Props, StreetLight } from '../props';
import { spanHeight, type BridgeSpan } from './spans';
import { distanceToShore, type Terrain } from './terrain';

/**
 * Lamps and benches outside the city blocks: lights down the middle of the highway,
 * along the bridges, the promenade, the pier and the riverside walk, and benches where
 * people would sit (shopping streets, the seafront, the river).
 */

export interface Bench {
  pos: Vec2;
  /** The way someone sitting on it faces, radians. */
  heading: number;
}

export interface Furniture {
  lamps: StreetLight[];
  benches: Bench[];
  /**
   * Lamps close enough to water for their light to show on it. The renderer draws a
   * soft reflection for each one.
   */
  waterLamps: StreetLight[];
}

const HIGHWAY_LAMP_SPACING = 55;
const BRIDGE_LAMP_SPACING = 32;
const WALK_LAMP_SPACING = 26;
const PIER_LAMP_SPACING = 20;
/** A lamp's light reaches the water from this far inland (m). */
const SHINE_REACH = 30;
/** Benches keep this far from lamps and trees (m). */
const BENCH_GAP = 2.5;
const NORTH = Math.PI / 2;
const SOUTH = -Math.PI / 2;

export function buildFurniture(
  graph: RoadGraph,
  ring: Polyline,
  city: Rect,
  blocks: readonly Block[],
  props: Props,
  spans: readonly BridgeSpan[],
  terrain: Terrain,
  rng: Rng,
): Furniture {
  const lamps: StreetLight[] = [];
  const benches: Bench[] = [];

  // Highway: a post in the middle with an arm over each side.
  for (const { pos, dir } of every(ring, HIGHWAY_LAMP_SPACING, 0)) {
    const side = headingOf(rightOf(dir));
    lamps.push({ pos, heading: side }, { pos, heading: side + Math.PI });
  }

  // The roads between the city and the highway, bridges included: lamps on both sides.
  for (const edge of graph.edges) {
    const joinsHighway =
      at(graph.nodes, edge.to).kind === 'rampJunction' && edge.type === 'arterial';
    if (!joinsHighway) continue;
    const span = spans.find((s) => s.kind === 'skyline' && s.line === edge.centerline);
    const out = at(edge.laneOffsets, 0) + 3;
    for (const { pos, dir, s } of every(edge.centerline, BRIDGE_LAMP_SPACING, 12)) {
      const base = span ? spanHeight(span, s) : 0;
      for (const sign of [1, -1]) {
        const post = add(pos, scale(rightOf(dir), sign * out));
        lamps.push({ pos: post, heading: headingOf(scale(rightOf(dir), -sign)), base });
      }
    }
  }

  // Promenade: lamps on the seaward edge, benches between them looking out to sea.
  const walk = terrain.promenade;
  for (let x = walk.minX + 8; x < walk.maxX - 4; x += WALK_LAMP_SPACING) {
    const onPier = Math.abs(x - terrain.pier.from.x) < terrain.pier.width;
    if (!onPier) lamps.push({ pos: { x, y: walk.maxY - 1 }, heading: SOUTH });
    const seat = { x: x + WALK_LAMP_SPACING / 2, y: walk.maxY - 2.4 };
    if (Math.abs(seat.x - terrain.pier.from.x) > terrain.pier.width) {
      benches.push({ pos: seat, heading: NORTH });
    }
  }

  // Pier: lamps on alternate sides, and a bench beside each one.
  const pier = terrain.pier;
  const pierLength = distance(pier.from, pier.to);
  for (let d = 10, k = 0; d < pierLength - 4; d += PIER_LAMP_SPACING, k++) {
    const side = k % 2 === 0 ? 1 : -1;
    const x = pier.from.x + side * (pier.width / 2 - 0.5);
    lamps.push({ pos: { x, y: pier.from.y + d }, heading: side > 0 ? Math.PI : 0 });
    benches.push({
      pos: { x: pier.from.x - side * (pier.width / 2 - 0.9), y: pier.from.y + d },
      heading: side > 0 ? Math.PI : 0,
    });
  }

  // Riverside walk, the length of the city: lamps by the bank, benches facing the river.
  for (let x = city.minX + 10; x < city.maxX; x += WALK_LAMP_SPACING + 4) {
    lamps.push({ pos: { x, y: terrain.riverNorthY + 3 }, heading: NORTH });
    benches.push({ pos: { x: x + 15, y: terrain.riverNorthY + 5.5 }, heading: SOUTH });
  }

  benches.push(...streetBenches(blocks, props, rng.fork('benches')));

  const waterLamps = lamps.filter(
    (l) => (l.base ?? 0) > 0 || distanceToShore(terrain, l.pos) < SHINE_REACH,
  );
  return { lamps, benches, waterLamps };
}

/** A bench on some sidewalks of the shopping and downtown blocks, facing the street. */
function streetBenches(blocks: readonly Block[], props: Props, rng: Rng): Bench[] {
  const benches: Bench[] = [];
  for (const block of blocks) {
    const busy = block.district === 'downtown' || block.district === 'commercial';
    for (const side of sidesOf(block.lot)) {
      const wanted = rng.chance(0.5);
      const share = rng.range(0.25, 0.75);
      if (!busy || block.use !== 'buildings' || !wanted) continue;
      // Just inside the sidewalk, against the buildings.
      const pos = add(
        {
          x: side.from.x + (side.to.x - side.from.x) * share,
          y: side.from.y + (side.to.y - side.from.y) * share,
        },
        scale(side.outward, SIDEWALK_WIDTH * 0.25),
      );
      const crowded =
        props.lights.some((l) => distance(l.pos, pos) < BENCH_GAP) ||
        props.trees.some((t) => distance(t.pos, pos) < BENCH_GAP);
      if (!crowded) benches.push({ pos, heading: headingOf(side.outward) });
    }
  }
  return benches;
}

function sidesOf(r: Rect): Array<{ from: Vec2; to: Vec2; outward: Vec2 }> {
  return [
    { from: { x: r.minX, y: r.minY }, to: { x: r.maxX, y: r.minY }, outward: { x: 0, y: -1 } },
    { from: { x: r.maxX, y: r.minY }, to: { x: r.maxX, y: r.maxY }, outward: { x: 1, y: 0 } },
    { from: { x: r.maxX, y: r.maxY }, to: { x: r.minX, y: r.maxY }, outward: { x: 0, y: 1 } },
    { from: { x: r.minX, y: r.maxY }, to: { x: r.minX, y: r.minY }, outward: { x: -1, y: 0 } },
  ];
}

/** Points every `spacing` meters along a line, starting `offset` meters in. */
function every(
  line: Polyline,
  spacing: number,
  offset: number,
): Array<{ pos: Vec2; dir: Vec2; s: number }> {
  const total = polylineLength(line);
  const out: Array<{ pos: Vec2; dir: Vec2; s: number }> = [];
  for (let s = offset; s < total - offset / 2; s += spacing)
    out.push({ ...pointAlong(line, s), s });
  return out;
}
