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
  /** Radius of the highway ring's rounded corners. 250 m allows full speed (80 km/h). */
  highwayCornerRadius: number;
  minInterchanges: number;
  maxInterchanges: number;
  /** Chance that a local street side gets a run of curb parking. */
  curbParkingChance: number;
  parkingLots: number;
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
