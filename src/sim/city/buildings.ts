import type { Rect } from '../geometry';
import type { Rng } from '../rng';
import type { Block, District } from './districts';

/** A simple building: a footprint, a height, and a few details for the roofline. */
export interface Building {
  blockId: number;
  footprint: Rect;
  /** Meters, to the top of the main block. */
  height: number;
  district: District;
  /** 0–1, for a little colour variation between neighbours. */
  shade: number;
  /** Houses get a pitched roof; everything else is flat-roofed. */
  roof: 'flat' | 'gable';
  /** Downtown towers: a narrower upper part on top of the main block, or null. */
  tower: { footprint: Rect; height: number } | null;
  /** Small boxes on a flat roof (air conditioning, stairwells, water tanks). */
  roofUnits: Rect[];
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
        const footprint = {
          minX: cx - bw / 2,
          maxX: cx + bw / 2,
          minY: cy - bh / 2,
          maxY: cy + bh / 2,
        };
        const height = rng.range(style.minHeight, style.maxHeight);
        const isHouse = block.district === 'suburban';
        // Some downtown buildings step back into a slimmer tower above the main block.
        const tower =
          block.district === 'downtown' && rng.chance(0.6)
            ? {
                footprint: shrink(footprint, rng.range(0.55, 0.75)),
                height: height * rng.range(0.3, 0.7),
              }
            : null;
        const roofTop = tower ? tower.footprint : footprint;
        buildings.push({
          blockId: block.id,
          footprint,
          height,
          district: block.district,
          shade: rng.float(),
          roof: isHouse ? 'gable' : 'flat',
          tower,
          roofUnits: isHouse ? [] : roofUnitsOn(roofTop, rng),
        });
      }
    }
  }
  return buildings;
}

/** The same rectangle scaled about its centre. */
function shrink(r: Rect, share: number): Rect {
  const cx = (r.minX + r.maxX) / 2;
  const cy = (r.minY + r.maxY) / 2;
  const hw = ((r.maxX - r.minX) * share) / 2;
  const hh = ((r.maxY - r.minY) * share) / 2;
  return { minX: cx - hw, maxX: cx + hw, minY: cy - hh, maxY: cy + hh };
}

/** One to three small boxes placed inside a roof, kept clear of its edges. */
function roofUnitsOn(roof: Rect, rng: Rng): Rect[] {
  const units: Rect[] = [];
  const margin = 1.5;
  const count = rng.int(1, 3);
  for (let k = 0; k < count; k++) {
    const w = rng.range(2, 4);
    const h = rng.range(2, 4);
    if (roof.maxX - roof.minX < w + 2 * margin || roof.maxY - roof.minY < h + 2 * margin) break;
    const x = rng.range(roof.minX + margin, roof.maxX - margin - w);
    const y = rng.range(roof.minY + margin, roof.maxY - margin - h);
    units.push({ minX: x, maxX: x + w, minY: y, maxY: y + h });
  }
  return units;
}
