import type { RoadType } from './types';

/**
 * Cross-section of each road type: how many lanes, how fast, how wide.
 * All widths in meters, speeds in meters per second.
 */

export const LANE_WIDTH = 3.2;

/** Gap between the curb and the sidewalk-side building line. */
export const SIDEWALK_WIDTH = 2.5;

/** Height of the sidewalk (curb) above the road (m). */
export const SIDEWALK_HEIGHT = 0.15;

/** Top of a lot's paving (parks, plazas), a little above the sidewalk (m). */
export const LOT_TOP = SIDEWALK_HEIGHT + 0.02;

/** Car parks sit at road level (cars drive in), just above the road surface (m). */
export const CAR_PARK_TOP = 0.03;

/** The gap left in the sidewalk for a car park's driveway (m). */
export const DRIVEWAY_WIDTH = 8;

/** Width of the curbside parking strip on local streets. */
export const PARKING_STRIP_WIDTH = 2.4;

/** Extra room added to a node's trim so right turns get a gentle radius. */
export const CORNER_MARGIN = 4;

const kmh = (v: number): number => v / 3.6;

export interface RoadProfile {
  speedLimit: number;
  /** Lanes per direction. */
  lanes: number;
  /** Half the width of the painted median on two-way roads. */
  medianHalf: number;
  /** Room beyond the outer lane: parking strip or shoulder. */
  edgeExtra: number;
  /** One-way roads center their lanes on the centerline. */
  oneWay: boolean;
}

export const PROFILES: Record<RoadType, RoadProfile> = {
  local: {
    speedLimit: kmh(45),
    lanes: 1,
    medianHalf: 0,
    edgeExtra: PARKING_STRIP_WIDTH,
    oneWay: false,
  },
  arterial: { speedLimit: kmh(60), lanes: 2, medianHalf: 0.5, edgeExtra: 0.6, oneWay: false },
  // Each highway side is one-way, but both sides share the ring's centerline like a
  // two-way road, which places them on either side of a 4 m median.
  highway: { speedLimit: kmh(90), lanes: 2, medianHalf: 2, edgeExtra: 1.5, oneWay: false },
  ramp: { speedLimit: kmh(55), lanes: 1, medianHalf: 0, edgeExtra: 1, oneWay: true },
};

/** Sideways offset of each lane from the centerline, index 0 = curb lane. */
export function laneOffsets(type: RoadType): number[] {
  const p = PROFILES[type];
  const offsets: number[] = [];
  for (let i = 0; i < p.lanes; i++) {
    offsets.push(
      p.oneWay
        ? LANE_WIDTH * ((p.lanes - 1) / 2 - i)
        : p.medianHalf + LANE_WIDTH * (p.lanes - i - 0.5),
    );
  }
  return offsets;
}

/** Distance from the centerline to the outer edge of the road surface on one side. */
export function halfWidth(type: RoadType): number {
  const p = PROFILES[type];
  return p.oneWay
    ? (p.lanes * LANE_WIDTH) / 2 + p.edgeExtra
    : p.medianHalf + p.lanes * LANE_WIDTH + p.edgeExtra;
}

/** Curb parking spot centre, measured from a local street's centerline. */
export const CURB_SPOT_OFFSET = LANE_WIDTH + PARKING_STRIP_WIDTH / 2;
