import { createStore } from 'zustand/vanilla';
import type { City } from '../sim/city/generateCity';
import type { Rect } from '../sim/geometry';

/**
 * A satellite view of the city: the 3D city photographed straight down in daylight,
 * once per city (see SceneRenderer.takeSatellite). The maps draw it under the route:
 * the full map (Map button or G), the explorer's mini-map and the dashboard GPS.
 */
export interface SatelliteImage {
  canvas: HTMLCanvasElement;
  /** The map area the picture covers, north up. */
  area: Rect;
  /** Picture pixels per meter. */
  scale: number;
}

const images = new WeakMap<City, SatelliteImage>();

/** Bumped whenever a picture is added, so React views can redraw. */
export const satelliteStore = createStore<{ version: number }>()(() => ({ version: 0 }));

export function satelliteFor(city: City): SatelliteImage | null {
  return images.get(city) ?? null;
}

export function setSatellite(city: City, image: SatelliteImage): void {
  images.set(city, image);
  satelliteStore.setState((s) => ({ version: s.version + 1 }));
}
