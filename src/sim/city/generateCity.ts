import { at, vec, type Polyline, type Rect } from '../geometry';
import { GraphBuilder } from '../roads/graphBuilder';
import { addHighway, setFlyoverFlats, type Interchange } from '../roads/highway';
import { buildParking } from '../roads/parking';
import { addNodeMovements, makeMovement } from '../roads/turns';
import type { ParkingLot, ParkingSpot, RoadGraph } from '../roads/types';
import { createRng, type Seed } from '../rng';
import { placeBillboards, type Billboard } from './billboards';
import { layParkPaths, type Park } from './parkPaths';
import { placeStands, type Stand } from './stands';
import { placeLandmark, type Landmark } from './landmarks';
import { layoutFromPlan, paintOf, planConfig, type CityPlan } from './plan';
import { DEFAULT_CITY_CONFIG, type CityConfig } from './config';
import { buildingsFor, type Building } from './buildings';
import { assignDistricts, type Block } from './districts';
import { buildProps, type Props } from './props';
import { buildScenery, type Scenery } from './scenery';
import {
  buildLayout,
  lineTypeOf,
  nodeKey,
  segmentEnds,
  segmentsAt,
  type StreetLayout,
} from './layout';

export interface City {
  seed: Seed;
  config: CityConfig;
  /** Everything, highway included. */
  bounds: Rect;
  blocks: Block[];
  buildings: Building[];
  graph: RoadGraph;
  /** The highway ring's centerline, closed and counter-clockwise. */
  highwayRing: Polyline;
  interchanges: Interchange[];
  parking: ParkingSpot[];
  lots: ParkingLot[];
  /** Trees, streetlights and parked cars. */
  props: Props;
  /** Landmarks placed in the map editor (none in a random city). */
  landmarks: Landmark[];
  /** Water, bridges, forest, signs and neon: only in a ready-made waterfront city. */
  scenery: Scenery | null;
  /** Lit adverts on rooftops and beside the highway. */
  billboards: Billboard[];
  /** Food carts, kiosks, stalls, café tables, bike racks and bins in front of buildings. */
  stands: Stand[];
  /** Footpaths, lamps and benches in the parks and plazas. */
  parks: Park[];
}

/**
 * Builds a whole city from a seed. Pure and deterministic: the same seed and config
 * always give an identical City, and nothing here touches the DOM or Three.js.
 *
 * Each stage gets its own forked random stream, so changing one stage never
 * reshuffles the others.
 */
export function generateCity(seed: Seed, config: CityConfig = DEFAULT_CITY_CONFIG): City {
  const rng = createRng(seed);
  const layout = buildLayout(config, rng.fork('layout'));
  const blocks = assignDistricts(layout, config, rng.fork('districts'));
  return buildCity(seed, config, layout, blocks);
}

/**
 * Builds the city designed in the map editor. The plan must pass checkPlan first.
 * Uses the same random streams as generateCity, so a plan made from a random city
 * (planFromCity) rebuilds that city exactly.
 */
export function generateCityFromPlan(
  plan: CityPlan,
  baseConfig: CityConfig = DEFAULT_CITY_CONFIG,
): City {
  const config = planConfig(plan, baseConfig);
  const rng = createRng(plan.seed);
  const layout = layoutFromPlan(plan, config, rng.fork('layout'));
  const blocks = assignDistricts(layout, config, rng.fork('districts'), (cells) =>
    paintOf(plan, cells),
  );
  return buildCity(plan.seed, config, layout, blocks);
}

/** Everything after the street layout and districts: roads, buildings, parking, props. */
function buildCity(seed: Seed, config: CityConfig, layout: StreetLayout, blocks: Block[]): City {
  const rng = createRng(seed);
  const buildings = buildingsFor(blocks, rng.fork('buildings'), config.skylineBoost);

  // Street nodes: every lattice point that still has streets. Two streets = a bend.
  const builder = new GraphBuilder();
  const latticeNodes = new Map<string, number>();
  for (let j = 0; j <= layout.rows; j++) {
    for (let i = 0; i <= layout.cols; i++) {
      const degree = segmentsAt(layout, i, j).length;
      if (degree === 0) continue;
      const pos = vec(at(layout.xs, i), at(layout.ys, j));
      latticeNodes.set(nodeKey(i, j), builder.addNode(pos, degree >= 3 ? 'intersection' : 'bend'));
    }
  }
  // Sorted so edge ids don't depend on Set insertion history.
  for (const key of [...layout.segments].sort()) {
    const [[i0, j0], [i1, j1]] = segmentEnds(key);
    const a = latticeNodes.get(nodeKey(i0, j0)) as number;
    const b = latticeNodes.get(nodeKey(i1, j1)) as number;
    builder.addRoad(a, b, [builder.node(a).pos, builder.node(b).pos], lineTypeOf(layout, key));
  }

  const highway = addHighway(builder, layout, latticeNodes, config, rng.fork('highway'));
  const graph = builder.finish();
  setFlyoverFlats(graph, highway.ring);

  for (const node of graph.nodes) {
    if (node.kind !== 'merge' && node.kind !== 'diverge') addNodeMovements(graph, node.id);
  }
  for (const spec of highway.movementSpecs) {
    makeMovement(
      graph,
      spec.node,
      at(graph.edges, spec.fromEdge),
      spec.fromLane,
      at(graph.edges, spec.toEdge),
      spec.toLane,
      spec.turn,
    );
  }

  const parking = buildParking(graph, blocks, config.curbParkingChance, rng.fork('parking'));
  const landmarks = blocks.flatMap((b) =>
    b.use === 'landmark' && b.landmark ? [placeLandmark(b.landmark, b.id, b.lot)] : [],
  );
  const parks = layParkPaths(blocks, landmarks);
  const props = buildProps(blocks, parking.spots, rng.fork('props'), landmarks, parks);
  const scenery = config.waterfront
    ? buildScenery(
        {
          config,
          layout,
          graph,
          ring: highway.ring,
          interchanges: highway.interchanges,
          blocks,
          buildings,
          props,
          landmarks,
        },
        rng.fork('scenery'),
      )
    : null;

  const billboards = placeBillboards(
    { graph, ring: highway.ring, blocks, buildings, terrain: scenery?.terrain ?? null },
    rng.fork('billboards'),
  );

  const stands = placeStands(
    {
      blocks,
      buildings,
      landmarks,
      parks,
      trees: [...props.trees, ...(scenery?.parkTrees ?? [])],
    },
    rng.fork('stands'),
  );

  return {
    seed,
    config,
    bounds: boundsOf(highway.ring),
    blocks,
    buildings,
    graph,
    highwayRing: highway.ring,
    interchanges: highway.interchanges,
    parking: parking.spots,
    lots: parking.lots,
    props,
    landmarks,
    scenery,
    billboards,
    stands,
    parks,
  };
}

/** Bounding box of the highway ring plus room for its lanes. */
function boundsOf(ring: Polyline): Rect {
  // Flyover ramps swing out up to about 20 m past the highway edge.
  const pad = 30;
  return {
    minX: Math.min(...ring.map((p) => p.x)) - pad,
    maxX: Math.max(...ring.map((p) => p.x)) + pad,
    minY: Math.min(...ring.map((p) => p.y)) - pad,
    maxY: Math.max(...ring.map((p) => p.y)) + pad,
  };
}
