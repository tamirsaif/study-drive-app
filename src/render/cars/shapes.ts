import type { CarKind } from '../../sim/vehicles/catalog';

/**
 * The outline of each car type, as a handful of cross-sections ("stations") from
 * nose to tail. carBody.ts stretches a smooth skin over them, the way a boat hull
 * is planked over its ribs. Sizes are real ones (meters), so cars keep true
 * proportions: that, more than detail, is what stops them looking like toys.
 *
 * Car coordinates: forward is −z, up is +y, the origin is on the road under the
 * middle of the car.
 */

/** What covers a strip of the skin between this station and the next one back. */
export type Surface = 'paint' | 'glass' | 'bed' | 'trim';

export interface Station {
  /** Distance behind the car's middle (m); negative is toward the nose. */
  z: number;
  /** Half-width here, as a share of the car's full half-width (noses and tails taper). */
  w: number;
  /** Height of the shoulder line, where the windows start (m). */
  belt: number;
  /** Height along the middle of the car: bonnet, roof or boot lid (m). */
  top: number;
  /** Where the top surface starts (roof edge or bonnet edge), as a share of the half-width. */
  rail: number;
  /** How far the roof or bonnet edge sits below `top` (m). */
  drop: number;
  /** From here back: the strip between the shoulder and the roof edge (side windows). */
  side: Surface;
  /** From here back: the top surface (bonnet, windshield, roof, rear window). */
  roof: Surface;
  /** A pickup's open bed: how far the floor sits below the bed rails (m). */
  bed?: number;
}

export interface CarShape {
  /** Ground clearance (m). */
  floor: number;
  wheelRadius: number;
  /** Front and rear axle positions (z, m). */
  axles: [number, number];
  /** Unpainted dark plastic along the sills (crossovers, SUVs, pickups). */
  cladding: boolean;
  /** Grille height (m): slim on cars, tall on trucks. */
  grille: number;
  /** A bright frame around the grille. */
  chromeGrille: boolean;
  roofRails: boolean;
  /** A lit sign on the roof. */
  taxiSign: boolean;
  /** Windows in the back doors (vans, whose flat tail has no sloping glass). */
  rearDoorGlass: boolean;
  /** Where black pillars split the side windows (z, m), between the doors. */
  pillars: number[];
  stations: Station[];
}

const P = 'paint';
const G = 'glass';
const B = 'bed';

/** One station, written as a compact row so a whole car reads like a small table. */
const st = (
  z: number,
  w: number,
  belt: number,
  top: number,
  rail: number,
  drop: number,
  side: Surface = P,
  roof: Surface = P,
  bed?: number,
): Station => ({ z, w, belt, top, rail, drop, side, roof, ...(bed ? { bed } : {}) });

const BASE = {
  cladding: false,
  grille: 0.12,
  chromeGrille: false,
  roofRails: false,
  taxiSign: false,
  rearDoorGlass: false,
  pillars: [] as number[],
};

const SEDAN: CarShape = {
  ...BASE,
  floor: 0.19,
  wheelRadius: 0.33,
  axles: [-1.42, 1.38],
  pillars: [0.4],
  stations: [
    st(-2.35, 0.9, 0.64, 0.7, 0.74, 0.04),
    st(-2.27, 0.985, 0.66, 0.73, 0.82, 0.05),
    st(-1.75, 1, 0.76, 0.83, 0.84, 0.05),
    st(-1.0, 1, 0.92, 0.98, 0.86, 0.04, G, G), // bottom of the windshield
    st(-0.2, 1, 0.94, 1.4, 0.74, 0.07, G, P),
    st(0.45, 1, 0.95, 1.45, 0.73, 0.07, G, P),
    st(1.05, 1, 0.96, 1.39, 0.72, 0.07, G, G), // rear window
    st(1.8, 1, 0.97, 1.03, 0.84, 0.04),
    st(2.27, 0.985, 0.95, 1.0, 0.82, 0.04),
    st(2.35, 0.91, 0.91, 0.97, 0.76, 0.04),
  ],
};

/**
 * The car you ride in: the sedan with a lower, flatter bonnet (so a strip of it
 * shows over the dashboard from the driver's seat) and a slightly taller roof with
 * a more swept-back windshield that runs back over the front seats (so the roof
 * doesn't crowd the view and the tops of the towers show).
 */
export const PLAYER_SHAPE: CarShape = {
  ...SEDAN,
  stations: [
    st(-2.35, 0.9, 0.67, 0.74, 0.74, 0.04),
    st(-2.27, 0.985, 0.69, 0.77, 0.82, 0.05),
    st(-1.75, 1, 0.79, 0.86, 0.84, 0.05),
    st(-1.0, 1, 0.86, 0.9, 0.86, 0.04, G, G),
    // Glass reaches back over the front seats (a panoramic windshield), then the roof.
    st(-0.3, 1, 0.94, 1.45, 0.74, 0.07, G, G),
    st(0.05, 1, 0.945, 1.48, 0.735, 0.07, G, P),
    st(0.45, 1, 0.95, 1.5, 0.73, 0.07, G, P),
    st(1.05, 1, 0.96, 1.44, 0.72, 0.07, G, G),
    ...SEDAN.stations.slice(7),
  ],
};

export const CAR_SHAPES: Record<CarKind, CarShape> = {
  sedan: SEDAN,
  taxi: { ...SEDAN, taxiSign: true },
  hatchback: {
    ...BASE,
    floor: 0.18,
    wheelRadius: 0.32,
    axles: [-1.28, 1.3],
    pillars: [0.35],
    stations: [
      st(-2.1, 0.9, 0.65, 0.71, 0.74, 0.04),
      st(-2.02, 0.985, 0.67, 0.74, 0.82, 0.05),
      st(-1.55, 1, 0.78, 0.86, 0.84, 0.05),
      st(-0.95, 1, 0.92, 0.99, 0.86, 0.04, G, G),
      st(-0.2, 1, 0.94, 1.43, 0.74, 0.07, G, P),
      st(0.6, 1, 0.95, 1.48, 0.73, 0.07, G, P),
      st(1.35, 1, 0.97, 1.43, 0.72, 0.07, G, G), // the hatch glass
      st(1.98, 0.985, 0.98, 1.03, 0.82, 0.04),
      st(2.1, 0.92, 0.9, 0.97, 0.76, 0.04),
    ],
  },
  crossover: {
    ...BASE,
    floor: 0.23,
    wheelRadius: 0.36,
    axles: [-1.38, 1.36],
    cladding: true,
    grille: 0.18,
    roofRails: true,
    pillars: [0.4],
    stations: [
      st(-2.275, 0.91, 0.75, 0.83, 0.75, 0.04),
      st(-2.19, 0.985, 0.77, 0.86, 0.83, 0.05),
      st(-1.65, 1, 0.9, 0.99, 0.86, 0.05),
      st(-1.0, 1, 1.04, 1.11, 0.87, 0.04, G, G),
      st(-0.25, 1, 1.06, 1.6, 0.75, 0.07, G, P),
      st(0.7, 1, 1.07, 1.66, 0.74, 0.07, G, P),
      st(1.6, 1, 1.09, 1.6, 0.73, 0.07, G, G),
      st(2.15, 0.985, 1.1, 1.15, 0.82, 0.04),
      st(2.275, 0.93, 1.0, 1.08, 0.78, 0.04),
    ],
  },
  suv: {
    ...BASE,
    floor: 0.27,
    wheelRadius: 0.4,
    axles: [-1.52, 1.5],
    cladding: true,
    grille: 0.3,
    chromeGrille: true,
    roofRails: true,
    pillars: [0.2, 1.3],
    stations: [
      st(-2.475, 0.93, 0.88, 0.99, 0.78, 0.04),
      st(-2.39, 0.99, 0.9, 1.02, 0.85, 0.05),
      st(-1.8, 1, 1.0, 1.1, 0.88, 0.05),
      st(-1.1, 1, 1.14, 1.21, 0.88, 0.04, G, G),
      st(-0.5, 1, 1.16, 1.76, 0.8, 0.07, G, P),
      st(0.8, 1, 1.17, 1.82, 0.79, 0.07, G, P),
      st(2.0, 1, 1.18, 1.78, 0.78, 0.07, G, G), // an upright tailgate window
      st(2.39, 0.99, 1.18, 1.22, 0.84, 0.04),
      st(2.475, 0.94, 1.1, 1.17, 0.8, 0.04),
    ],
  },
  pickup: {
    ...BASE,
    floor: 0.29,
    wheelRadius: 0.41,
    axles: [-1.75, 1.72],
    cladding: true,
    grille: 0.34,
    chromeGrille: true,
    pillars: [-0.25],
    stations: [
      st(-2.675, 0.94, 0.92, 1.03, 0.8, 0.04),
      st(-2.59, 0.99, 0.94, 1.06, 0.86, 0.05),
      st(-1.95, 1, 1.04, 1.14, 0.89, 0.05),
      st(-1.25, 1, 1.16, 1.23, 0.89, 0.04, G, G),
      st(-0.7, 1, 1.18, 1.8, 0.81, 0.07, G, P),
      st(0.3, 1, 1.19, 1.86, 0.8, 0.07, P, G), // back of the cab
      st(0.46, 1, 1.2, 1.25, 0.94, 0.01, P, B),
      st(0.5, 1, 1.2, 1.25, 0.94, 0.01, P, B, 0.42), // the open bed
      st(2.56, 1, 1.2, 1.25, 0.94, 0.01, P, B, 0.42),
      st(2.6, 1, 1.2, 1.25, 0.94, 0.01), // tailgate
      st(2.675, 0.95, 1.1, 1.22, 0.9, 0.02),
    ],
  },
  van: {
    ...BASE,
    floor: 0.25,
    wheelRadius: 0.37,
    axles: [-1.72, 1.6],
    grille: 0.2,
    rearDoorGlass: true,
    stations: [
      st(-2.6, 0.93, 0.86, 0.97, 0.78, 0.04),
      st(-2.52, 0.99, 0.88, 1.0, 0.86, 0.05),
      st(-2.05, 1, 1.02, 1.12, 0.89, 0.05, G, G), // a short bonnet, a tall windshield
      st(-1.35, 1, 1.1, 2.16, 0.87, 0.08, G, P), // front door window
      st(-0.45, 1, 1.12, 2.25, 0.87, 0.08), // the cargo area has no side windows
      st(2.45, 1, 1.12, 2.25, 0.87, 0.08),
      st(2.6, 0.96, 1.12, 2.2, 0.84, 0.08),
    ],
  },
  luxury: {
    ...BASE,
    floor: 0.17,
    wheelRadius: 0.35,
    axles: [-1.6, 1.55],
    grille: 0.2,
    chromeGrille: true,
    pillars: [0.5],
    stations: [
      st(-2.525, 0.9, 0.66, 0.73, 0.74, 0.04),
      st(-2.44, 0.985, 0.68, 0.76, 0.82, 0.05),
      st(-1.85, 1, 0.78, 0.85, 0.84, 0.05),
      st(-0.95, 1, 0.93, 0.99, 0.86, 0.04, G, G),
      st(-0.1, 1, 0.95, 1.41, 0.74, 0.07, G, P),
      st(0.65, 1, 0.96, 1.46, 0.73, 0.07, G, P),
      st(1.35, 1, 0.97, 1.39, 0.72, 0.07, G, G),
      st(2.05, 1, 0.98, 1.03, 0.84, 0.04),
      st(2.44, 0.985, 0.95, 1.0, 0.82, 0.04),
      st(2.525, 0.91, 0.91, 0.97, 0.76, 0.04),
    ],
  },
  coupe: {
    ...BASE,
    floor: 0.15,
    wheelRadius: 0.34,
    axles: [-1.38, 1.32],
    stations: [
      st(-2.225, 0.9, 0.56, 0.62, 0.74, 0.04),
      st(-2.14, 0.985, 0.58, 0.64, 0.82, 0.05),
      st(-1.55, 1, 0.68, 0.74, 0.85, 0.05),
      st(-0.55, 1, 0.84, 0.9, 0.86, 0.04, G, G), // a long bonnet
      st(0.2, 1, 0.86, 1.28, 0.72, 0.06, G, P),
      st(0.7, 1, 0.87, 1.31, 0.71, 0.06, G, G), // glass sloping all the way to the tail
      st(1.75, 1, 0.9, 0.96, 0.82, 0.04),
      st(2.14, 0.985, 0.88, 0.93, 0.82, 0.04),
      st(2.225, 0.91, 0.84, 0.9, 0.76, 0.04),
    ],
  },
};
