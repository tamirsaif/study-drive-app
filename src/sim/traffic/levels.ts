/**
 * How busy the streets are. Every level has working traffic lights; the levels only
 * change how many other cars there are and how they drive.
 */
export const TRAFFIC_LEVELS = ['off', 'light', 'heavy'] as const;
export type TrafficLevel = (typeof TRAFFIC_LEVELS)[number];

export interface TrafficConfig {
  /** Size of the car pool: how many AI cars exist around the player at once. */
  cars: number;
  /** Each driver's preferred speed, as a share of the road's normal cruise speed. */
  speedShare: readonly [number, number];
  /** Time gap a driver keeps to the car ahead (s). Busier traffic drives closer. */
  headway: number;
}

export const TRAFFIC_CONFIG: Record<TrafficLevel, TrafficConfig> = {
  off: { cars: 0, speedShare: [0.9, 1.05], headway: 1.5 },
  light: { cars: 30, speedShare: [0.88, 1.05], headway: 1.5 },
  // Heavy traffic: four times the cars, and they drive a little slower and closer.
  heavy: { cars: 120, speedShare: [0.75, 0.95], headway: 1.2 },
};
