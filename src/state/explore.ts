import { createStore } from 'zustand/vanilla';
import type { TimeOfDay, Weather } from './persistence';

/**
 * The explorer (?explore): fly round the whole city without a trip, to see what it
 * holds and spot things to fix. React's overlay writes the settings and "fly to"
 * requests; the 3D engine writes where the camera is and what the frame costs.
 */
export interface ExploreState {
  timeOfDay: TimeOfDay;
  weather: Weather;
  /** People on the sidewalks round the camera. */
  people: boolean;
  /**
   * A request to move the camera: map point, eye height (m) and, if given, which way
   * to look (heading and pitch, radians). `id` changes with every request.
   */
  flyTo: {
    id: number;
    x: number;
    y: number;
    height: number;
    look: { heading: number; pitch: number } | null;
  } | null;
  /** Where the camera is (map meters), its height and heading (radians, 0 = east). */
  camera: { x: number; y: number; height: number; heading: number };
  /** The last frame's draw calls and triangles, to check against the budget. */
  calls: number;
  triangles: number;
}

export const exploreStore = createStore<ExploreState>()(() => ({
  timeOfDay: 'night',
  weather: 'clear',
  people: true,
  flyTo: null,
  camera: { x: 0, y: 0, height: 40, heading: 0 },
  calls: 0,
  triangles: 0,
}));

let nextFly = 1;

/** Asks the engine to move the camera to (x, y) on the map, `height` m up. */
export function flyTo(
  x: number,
  y: number,
  height: number,
  look: { heading: number; pitch: number } | null = null,
): void {
  exploreStore.setState({ flyTo: { id: nextFly++, x, y, height, look } });
}

/** True when the page was opened with ?explore. */
export function isExploreRequested(): boolean {
  return new URLSearchParams(window.location.search).has('explore');
}
