/** A side of the city: north is +y on the map, east is +x. */
export type Side = 'north' | 'south' | 'east' | 'west';

/** Water around a ready-made city: the sea to the north and a river to the south. */
export interface WaterfrontConfig {
  /** Width of the paved walk between the north street and the sand (m). */
  promenadeWidth: number;
  /** How far the sand runs out from the walk before it is under water (m). */
  beachDepth: number;
  /** The river's near and far bank, as distances south of the south street (m). */
  riverNear: number;
  riverFar: number;
}

/** Knobs for the city generator. Defaults give a ~1.3 km city like the plan describes. */
export interface CityConfig {
  /** Blocks across (west to east) and down (south to north). */
  cols: number;
  rows: number;
  /** Each column/row gets a random width in this range, so it doesn't look like graph paper. */
  minBlockSize: number;
  maxBlockSize: number;
  /** Every Nth grid line is a wider, faster arterial road. */
  arterialEvery: number;
  /** Share of blocks we try to merge with a neighbour by removing the street between. */
  mergeShare: number;
  /** Distance from the outer city street to the highway ring's centerline. */
  highwayGap: number;
  /** Radius of the highway ring's rounded corners. 250 m allows full speed (90 km/h). */
  highwayCornerRadius: number;
  minInterchanges: number;
  maxInterchanges: number;
  /** Chance that a local street side gets a run of curb parking. */
  curbParkingChance: number;
  parkingLots: number;

  // ----- Optional extras, used by ready-made cities (see presets/). -----

  /** A different highway distance on some sides, to leave room for water. */
  highwayGaps?: Partial<Record<Side, number>>;
  /**
   * Exactly which arterial streets get a highway interchange on each side, by grid
   * line number. Without this, 4–6 are picked at random.
   */
  interchangeLines?: Partial<Record<Side, number[]>>;
  /** What the exit signs call an interchange, keyed "side:line" (e.g. "south:8"). */
  exitNames?: Record<string, string>;
  /** One interchange road built as a tall bridge: its side, grid line and height (m). */
  bridge?: { side: Side; line: number; peak: number };
  /** Makes downtown taller toward its middle (1 = no change), for a real skyline. */
  skylineBoost?: number;
  /** Sea, beach and river. Without this the city sits on plain land. */
  waterfront?: WaterfrontConfig;
}

export const DEFAULT_CITY_CONFIG: CityConfig = {
  cols: 16,
  rows: 16,
  minBlockSize: 70,
  maxBlockSize: 90,
  arterialEvery: 4,
  mergeShare: 0.11,
  highwayGap: 120,
  highwayCornerRadius: 250,
  minInterchanges: 4,
  maxInterchanges: 6,
  curbParkingChance: 0.35,
  parkingLots: 3,
};
