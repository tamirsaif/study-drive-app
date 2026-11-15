import { rectCenter, type Rect, type Vec2 } from '../geometry';

/**
 * Landmarks: special places you can put on a block in the map editor. The sim only
 * decides where each one sits and how big it is; src/render/landmarks.ts draws it.
 */

export const LANDMARK_KINDS = ['plaza', 'tower', 'stadium', 'pond', 'wheel'] as const;
export type LandmarkKind = (typeof LANDMARK_KINDS)[number];

export interface LandmarkInfo {
  label: string;
  /** Smallest block (in grid cells, either way round) the landmark fits on. */
  minCells: [number, number];
}

export const LANDMARK_INFO: Record<LandmarkKind, LandmarkInfo> = {
  plaza: { label: 'Plaza with fountain', minCells: [1, 1] },
  tower: { label: 'Landmark tower', minCells: [1, 1] },
  stadium: { label: 'Stadium', minCells: [2, 2] },
  pond: { label: 'Park with a pond', minCells: [1, 1] },
  wheel: { label: 'Ferris wheel', minCells: [1, 1] },
};

export interface Landmark {
  kind: LandmarkKind;
  blockId: number;
  center: Vec2;
  /** Size of the main feature on the ground (m), x by y, before `heading`. */
  size: Vec2;
  /** Height of the main feature (m). */
  height: number;
  /** 0 or PI/2: long axis along x or along y (stadium, wheel). */
  heading: number;
}

/** Places one landmark in the middle of a block's lot, sized to fit it. */
export function placeLandmark(kind: LandmarkKind, blockId: number, lot: Rect): Landmark {
  const w = lot.maxX - lot.minX;
  const d = lot.maxY - lot.minY;
  const short = Math.min(w, d);
  const center = rectCenter(lot);
  const alongX = w >= d;
  const heading = alongX ? 0 : Math.PI / 2;
  const long = Math.max(w, d);
  switch (kind) {
    case 'plaza': {
      // The fountain basin; the rest of the lot is paving.
      const r = Math.min(short * 0.2, 16);
      return { kind, blockId, center, size: { x: 2 * r, y: 2 * r }, height: 4, heading: 0 };
    }
    case 'tower': {
      const side = Math.min(short * 0.55, 34);
      return { kind, blockId, center, size: { x: side, y: side }, height: 180, heading: 0 };
    }
    case 'stadium': {
      // An oval, long axis along the block's long side.
      const size = { x: long * 0.85, y: short * 0.85 };
      return { kind, blockId, center, size, height: 24, heading };
    }
    case 'pond': {
      const size = { x: long * 0.6, y: short * 0.55 };
      return { kind, blockId, center, size, height: 0, heading };
    }
    case 'wheel': {
      // A wheel standing on edge; it faces across the block's short side.
      const diameter = Math.min(long * 0.75, 60);
      return { kind, blockId, center, size: { x: diameter, y: 8 }, height: diameter + 6, heading };
    }
  }
}

/** True if the point is on the landmark's main feature (no trees or props there). */
export function onLandmark(l: Landmark, p: Vec2, margin = 0): boolean {
  const dx = p.x - l.center.x;
  const dy = p.y - l.center.y;
  // Turn the point into the landmark's own axes.
  const [u, v] = l.heading === 0 ? [dx, dy] : [dy, -dx];
  const hx = l.size.x / 2 + margin;
  const hy = l.size.y / 2 + margin;
  if (l.kind === 'pond' || l.kind === 'stadium' || l.kind === 'plaza') {
    return (u / hx) ** 2 + (v / hy) ** 2 <= 1;
  }
  return Math.abs(u) <= hx && Math.abs(v) <= hy;
}
