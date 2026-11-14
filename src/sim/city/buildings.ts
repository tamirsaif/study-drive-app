import type { Rect } from '../geometry';
import type { Rng } from '../rng';
import type { Block, District } from './districts';

/** A grey-box building: a footprint on the ground and a height. */
export interface Building {
  blockId: number;
  footprint: Rect;
  /** Meters. */
  height: number;
  district: District;
  /** 0–1, for a little colour variation between neighbours. */
  shade: number;
}

interface DistrictStyle {
  /** Rough width of one building plot (m). */
  plot: number;
  /** Empty space kept around each building inside its plot (m). */
  gap: number;
  minHeight: number;
  maxHeight: number;
}

const STYLES: Record<District, DistrictStyle> = {
  downtown: { plot: 34, gap: 2, minHeight: 30, maxHeight: 80 },
  commercial: { plot: 24, gap: 1.5, minHeight: 6, maxHeight: 15 },
  residential: { plot: 28, gap: 3, minHeight: 10, maxHeight: 25 },
  suburban: { plot: 18, gap: 4, minHeight: 5, maxHeight: 8 },
};

/**
 * Splits each building block's lot into a grid of plots sized for its district and
 * puts one box on each, with a gap so neighbours never touch. Parks and parking
 * lots get no buildings. Deterministic: the same seed gives the same skyline.
 */
export function buildingsFor(blocks: readonly Block[], rng: Rng): Building[] {
  const buildings: Building[] = [];
  for (const block of blocks) {
    if (block.use !== 'buildings') continue;
    const style = STYLES[block.district];
    const r = block.lot;
    const nx = Math.max(1, Math.round((r.maxX - r.minX) / style.plot));
    const ny = Math.max(1, Math.round((r.maxY - r.minY) / style.plot));
    const w = (r.maxX - r.minX) / nx;
    const h = (r.maxY - r.minY) / ny;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        // Each building fills a random share of its plot, so the street edge varies.
        const fill = rng.range(0.7, 1);
        const bw = (w - 2 * style.gap) * fill;
        const bh = (h - 2 * style.gap) * fill;
        const cx = r.minX + w * (i + 0.5);
        const cy = r.minY + h * (j + 0.5);
        buildings.push({
          blockId: block.id,
          footprint: { minX: cx - bw / 2, maxX: cx + bw / 2, minY: cy - bh / 2, maxY: cy + bh / 2 },
          height: rng.range(style.minHeight, style.maxHeight),
          district: block.district,
          shade: rng.float(),
        });
      }
    }
  }
  return buildings;
}
