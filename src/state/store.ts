import { createStore } from 'zustand/vanilla';

/**
 * The shared state between the 3D engine and the React overlay. The engine writes
 * a few times a second; React components subscribe to the parts they show.
 * Plain values only, so neither side depends on the other's internals.
 */
export interface DriveStatus {
  /** Seconds left on the study timer. */
  timeLeft: number;
  phase: 'cruising' | 'finalLeg' | 'arriving' | 'parked';
  speedKmh: number;
  signal: 'left' | 'right' | null;
  cameraMode: 'driver' | 'chase';
  /** Seconds early (−) or late (+) once parked. */
  arrivalError: number | null;
  speedUp: number;
}

export const driveStore = createStore<DriveStatus>()(() => ({
  timeLeft: 0,
  phase: 'cruising',
  speedKmh: 0,
  signal: null,
  cameraMode: 'driver',
  arrivalError: null,
  speedUp: 1,
}));
