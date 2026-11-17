import { at, type Polyline, type Rect } from '../../geometry';
import type { Interchange } from '../../roads/highway';
import type { RoadGraph } from '../../roads/types';
import type { Rng } from '../../rng';
import type { Building } from '../buildings';
import type { CityConfig } from '../config';
import type { Block } from '../districts';
import type { Landmark } from '../landmarks';
import type { StreetLayout } from '../layout';
import type { Props, StreetLight, Tree } from '../props';
import { buildFurniture, type Bench } from './furniture';
import { buildNeonSigns, type NeonSign } from './neonSigns';
import { buildPlants } from './plants';
import { RoadIndex } from './roadIndex';
import { buildRoadSigns, type RoadSign } from './roadSigns';
import { buildSpans, type BridgeSpan } from './spans';
import { buildTerrain, type Terrain } from './terrain';

/**
 * Scenery: everything in a ready-made waterfront city that isn't a road or a block.
 * The sea, beach and river; the bridges over them; the forest round the highway; and
 * the small things that make streets feel lived in (benches, signs, neon).
 *
 * All of it is decided here, in plain data, so tests can check the rules (no tree on a
 * road, every water crossing has a bridge). src/render/scenery*.ts only draws it.
 */
export interface Scenery {
  terrain: Terrain;
  spans: BridgeSpan[];
  /** Pines round the highway. */
  forest: Tree[];
  /** Leafy trees in the riverside park. */
  parkTrees: Tree[];
  palms: Tree[];
  /** Lamps beyond the city blocks: highway, bridges, promenade, pier, riverside. */
  lamps: StreetLight[];
  /** The lamps near water, whose light reflects in it. */
  waterLamps: StreetLight[];
  benches: Bench[];
  signs: RoadSign[];
  neon: NeonSign[];
  /**
   * Roads worth driving for the view, as [edge id, how much more likely]. The route
   * planner leans toward them, so trips find the bridge and the seafront.
   */
  scenicEdges: Array<[number, number]>;
  /**
   * The city's best view, as the id of the road to drive: the Skyline Bridge, heading
   * into the city. Trips with time to spare go there once. null if there is no bridge.
   */
  viewDrive: number | null;
}

export interface SceneryInput {
  config: CityConfig;
  layout: StreetLayout;
  graph: RoadGraph;
  ring: Polyline;
  interchanges: Interchange[];
  blocks: Block[];
  buildings: Building[];
  props: Props;
  landmarks: Landmark[];
}

/** How much the planner favours each kind of scenic road. */
const BRIDGE_PULL = 6;
/** Leaving the highway at the bridge's exit, to drive in over it toward the skyline. */
const BRIDGE_EXIT_PULL = 8;
/** Any road out to the highway: the ring is a good drive here (forest, sea, skyline). */
const TO_HIGHWAY_PULL = 2.5;
const SEAFRONT_PULL = 1.8;

export function buildScenery(input: SceneryInput, rng: Rng): Scenery {
  const { config, layout, graph, ring, blocks } = input;
  const city: Rect = {
    minX: at(layout.xs, 0),
    maxX: at(layout.xs, layout.cols),
    minY: at(layout.ys, 0),
    maxY: at(layout.ys, layout.rows),
  };
  const terrain = buildTerrain(layout, config);
  const spans = buildSpans(graph, ring, terrain);
  const plants = buildPlants(ring, city, terrain, new RoadIndex(graph), rng.fork('plants'));
  const furniture = buildFurniture(
    graph,
    ring,
    city,
    blocks,
    input.props,
    spans,
    terrain,
    rng.fork('furniture'),
  );
  const bridge = graph.edges.find((e) => e.elevated && e.type === 'arterial');
  // The same bridge, driven the other way: from the highway toward the skyline.
  const inbound = graph.edges.find(
    (e) => e.elevated && e.type === 'arterial' && at(graph.nodes, e.from).kind === 'rampJunction',
  );
  const signs = buildRoadSigns(graph, layout, config, input.interchanges, input.landmarks, [
    { name: 'Beach & Pier', pos: terrain.pier.from },
    ...(bridge ? [{ name: 'Skyline Bridge', pos: at(graph.nodes, bridge.from).pos }] : []),
  ]);
  return {
    terrain,
    spans,
    ...plants,
    ...furniture,
    signs,
    neon: buildNeonSigns(blocks, input.buildings, rng.fork('neon')),
    scenicEdges: scenicEdges(graph, city),
    viewDrive: inbound?.id ?? null,
  };
}

/**
 * The bridge (both ways), the highway exits that lead to it, the other roads out to
 * the highway, and the seafront street.
 */
function scenicEdges(graph: RoadGraph, city: Rect): Array<[number, number]> {
  const scenic: Array<[number, number]> = [];
  const bridgeEnds = new Set<number>();
  for (const e of graph.edges) {
    if (e.elevated && e.type === 'arterial') bridgeEnds.add(e.from).add(e.to);
  }
  for (const e of graph.edges) {
    const toJunction = at(graph.nodes, e.to).kind === 'rampJunction';
    if (e.elevated && e.type === 'arterial') scenic.push([e.id, BRIDGE_PULL]);
    else if (e.type === 'arterial' && toJunction) scenic.push([e.id, TO_HIGHWAY_PULL]);
    else if (e.type === 'ramp' && toJunction && bridgeEnds.has(e.to)) {
      scenic.push([e.id, BRIDGE_EXIT_PULL]);
    }
    // The north street runs along the promenade and the beach.
    const onSeafront = e.centerline.every((p) => Math.abs(p.y - city.maxY) < 1);
    if (onSeafront) scenic.push([e.id, SEAFRONT_PULL]);
  }
  return scenic;
}
