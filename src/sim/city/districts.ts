import { rectCenter, type Rect } from '../geometry';
import { halfWidth, SIDEWALK_WIDTH } from '../roads/profiles';
import type { Rng } from '../rng';
import type { CityConfig } from './config';
import type { LandmarkKind } from './landmarks';
import type { CellRange, StreetLayout } from './layout';

export const DISTRICTS = ['downtown', 'commercial', 'residential', 'suburban'] as const;
export type District = (typeof DISTRICTS)[number];
export type BlockUse = 'buildings' | 'park' | 'parkingLot' | 'landmark';

/** What the map editor lets you put on a block. */
export type BlockPaint = District | 'park' | 'parkingLot' | LandmarkKind;

export interface Block {
  id: number;
  cells: CellRange;
  /** Rectangle between the centerlines of the surrounding streets. */
  bounds: Rect;
  /** The buildable land inside the sidewalks. */
  lot: Rect;
  district: District;
  use: BlockUse;
  /** Which landmark stands here when use is 'landmark', otherwise null. */
  landmark: LandmarkKind | null;
}

/**
 * Gives every block a district by its distance from a (slightly shifted) city centre,
 * with a little noise so the rings look organic: downtown in the middle, then shops,
 * then apartments, then houses at the edge. A few large merged blocks near the edge
 * become parks, and a few merged blocks closer in become parking lots.
 *
 * With `paintOf` (a map-editor plan), each painted block gets what was painted on it
 * and no parks or parking lots are added at random: the plan decides those.
 */
export function assignDistricts(
  layout: StreetLayout,
  config: CityConfig,
  rng: Rng,
  paintOf?: (cells: CellRange) => BlockPaint | undefined,
): Block[] {
  const width = (layout.xs[layout.cols] as number) - (layout.xs[0] as number);
  const height = (layout.ys[layout.rows] as number) - (layout.ys[0] as number);
  const avgBlock = (config.minBlockSize + config.maxBlockSize) / 2;
  const centre = { x: rng.range(-avgBlock, avgBlock), y: rng.range(-avgBlock, avgBlock) };

  const blocks: Block[] = layout.blocks.map((cells, id) => {
    const bounds = blockBounds(layout, cells);
    const c = rectCenter(bounds);
    const d =
      Math.hypot((c.x - centre.x) / (width / 2), (c.y - centre.y) / (height / 2)) +
      rng.range(-0.07, 0.07);
    return {
      id,
      cells,
      bounds,
      lot: blockLot(layout, cells, bounds),
      district: districtAt(d),
      use: 'buildings',
      landmark: null,
    } satisfies Block;
  });

  if (paintOf) {
    for (const block of blocks) {
      const paint = paintOf(block.cells);
      if (paint) applyPaint(block, paint);
    }
    return blocks;
  }

  const area = (b: Block): number => (b.cells.c1 - b.cells.c0 + 1) * (b.cells.r1 - b.cells.r0 + 1);
  const isMerged = (b: Block): boolean => area(b) > 1;
  // Shuffle first, then a stable sort: biggest first, ties in random order.
  const byAreaDesc = (list: Block[]): Block[] =>
    rng.shuffle(list).sort((a, b) => area(b) - area(a));

  const parkCount = rng.int(1, 2);
  const parkCandidates = byAreaDesc(
    blocks.filter(
      (b) => isMerged(b) && (b.district === 'suburban' || b.district === 'residential'),
    ),
  );
  const parks = pickWithFallback(parkCandidates, blocks, parkCount);
  for (const b of parks) b.use = 'park';

  const lotCandidates = rng.shuffle(
    blocks.filter(
      (b) =>
        b.use === 'buildings' &&
        isMerged(b) &&
        (b.district === 'commercial' || b.district === 'residential'),
    ),
  );
  const lots = pickWithFallback(
    lotCandidates,
    blocks.filter((b) => b.use === 'buildings'),
    config.parkingLots,
  );
  for (const b of lots) b.use = 'parkingLot';

  return blocks;
}

/** Sets a block to what the editor painted on it. Landmarks keep the auto district. */
function applyPaint(block: Block, paint: BlockPaint): void {
  if ((DISTRICTS as readonly string[]).includes(paint)) {
    block.district = paint as District;
  } else if (paint === 'park' || paint === 'parkingLot') {
    block.use = paint;
  } else {
    block.use = 'landmark';
    block.landmark = paint as LandmarkKind;
  }
}

function districtAt(d: number): District {
  if (d < 0.3) return 'downtown';
  if (d < 0.55) return 'commercial';
  if (d < 0.85) return 'residential';
  return 'suburban';
}

/** Takes `count` from the preferred list, topping up from `all` if it runs short. */
function pickWithFallback(preferred: Block[], all: Block[], count: number): Block[] {
  const picked = preferred.slice(0, count);
  for (const b of all) {
    if (picked.length >= count) break;
    if (!picked.includes(b)) picked.push(b);
  }
  return picked;
}

function blockBounds(layout: StreetLayout, cells: CellRange): Rect {
  return {
    minX: layout.xs[cells.c0] as number,
    maxX: layout.xs[cells.c1 + 1] as number,
    minY: layout.ys[cells.r0] as number,
    maxY: layout.ys[cells.r1 + 1] as number,
  };
}

/** Shrinks the block by each surrounding street's half-width plus the sidewalk. */
function blockLot(layout: StreetLayout, cells: CellRange, bounds: Rect): Rect {
  const inset = (type: 'local' | 'arterial' | undefined): number =>
    halfWidth(type ?? 'local') + SIDEWALK_WIDTH;
  return {
    minX: bounds.minX + inset(layout.verticalLines[cells.c0]),
    maxX: bounds.maxX - inset(layout.verticalLines[cells.c1 + 1]),
    minY: bounds.minY + inset(layout.horizontalLines[cells.r0]),
    maxY: bounds.maxY - inset(layout.horizontalLines[cells.r1 + 1]),
  };
}
