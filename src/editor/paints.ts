import type { BlockPaint, District } from '../sim/city/districts';
import { LANDMARK_INFO, LANDMARK_KINDS, type LandmarkKind } from '../sim/city/landmarks';

/** Names, colours and icons for everything the paint tool can put on a block. */

export const DISTRICT_COLORS: Record<District, string> = {
  downtown: '#8f9bb3',
  commercial: '#e3bd84',
  residential: '#efd8a6',
  suburban: '#f3ece0',
};

export const AREA_PAINTS: ReadonlyArray<{ paint: BlockPaint; label: string; hint: string }> = [
  { paint: 'downtown', label: 'Downtown', hint: 'Tall office towers' },
  { paint: 'commercial', label: 'Shops', hint: 'Low shops and offices' },
  { paint: 'residential', label: 'Apartments', hint: 'Mid-rise flats' },
  { paint: 'suburban', label: 'Houses', hint: 'Small houses with roofs' },
  { paint: 'park', label: 'Park', hint: 'Grass and trees' },
  { paint: 'parkingLot', label: 'Parking lot', hint: 'A car park the trip can end in' },
];

export const LANDMARK_ICONS: Record<LandmarkKind, string> = {
  plaza: '⛲',
  tower: '🗼',
  stadium: '🏟️',
  pond: '🦆',
  wheel: '🎡',
};

export const LANDMARK_PAINTS = LANDMARK_KINDS.map((kind) => ({
  paint: kind as BlockPaint,
  label: LANDMARK_INFO[kind].label,
  icon: LANDMARK_ICONS[kind],
  hint:
    LANDMARK_INFO[kind].minCells[0] > 1
      ? `Needs a block of at least ${LANDMARK_INFO[kind].minCells.join(' × ')} squares`
      : 'Fits on any block',
}));

const OTHER_COLORS: Record<Exclude<BlockPaint, District>, string> = {
  park: '#6fb86a',
  parkingLot: '#c4c4c4',
  plaza: '#d6cfc2',
  tower: '#7f8aa6',
  stadium: '#b9b4ab',
  pond: '#6fb86a',
  wheel: '#86c27a',
};

export function paintColor(paint: BlockPaint): string {
  return paint in DISTRICT_COLORS
    ? DISTRICT_COLORS[paint as District]
    : OTHER_COLORS[paint as Exclude<BlockPaint, District>];
}

export function isLandmark(paint: BlockPaint): paint is LandmarkKind {
  return (LANDMARK_KINDS as readonly string[]).includes(paint);
}
