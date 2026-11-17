import { distance, pointAlong, polylineLength, type Polyline, type Vec2 } from '../../geometry';
import { halfWidth, LANE_WIDTH } from '../../roads/profiles';
import type { RoadGraph } from '../../roads/types';

/**
 * Answers "how far is this point from the nearest road?" quickly. Scenery (trees,
 * benches, signs) uses it so nothing is ever placed on the tarmac.
 *
 * Roads are sampled every few meters into a grid of buckets, so a question only looks
 * at the samples in the buckets around the point instead of at every road in the city.
 */

const CELL = 40;
const SAMPLE_STEP = 5;

interface Sample {
  pos: Vec2;
  /** Half the road's width at this sample (m). */
  reach: number;
}

export class RoadIndex {
  private readonly cells = new Map<string, Sample[]>();

  constructor(graph: RoadGraph) {
    for (const edge of graph.edges) this.addLine(edge.centerline, halfWidth(edge.type));
    for (const m of graph.movements) this.addLine(m.path, LANE_WIDTH);
  }

  /**
   * Distance from `p` to the edge of the nearest road surface (m), negative on a road.
   * Anything further than one bucket away just reports "at least a bucket" (40 m).
   */
  clearance(p: Vec2): number {
    let best = CELL;
    const cx = Math.floor(p.x / CELL);
    const cy = Math.floor(p.y / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const s of this.cells.get(`${cx + dx}:${cy + dy}`) ?? []) {
          best = Math.min(best, distance(p, s.pos) - s.reach);
        }
      }
    }
    return best;
  }

  private addLine(line: Polyline, reach: number): void {
    const total = polylineLength(line);
    const steps = Math.max(1, Math.ceil(total / SAMPLE_STEP));
    for (let k = 0; k <= steps; k++) {
      const pos = pointAlong(line, (total * k) / steps).pos;
      const key = `${Math.floor(pos.x / CELL)}:${Math.floor(pos.y / CELL)}`;
      let list = this.cells.get(key);
      if (!list) this.cells.set(key, (list = []));
      list.push({ pos, reach });
    }
  }
}
