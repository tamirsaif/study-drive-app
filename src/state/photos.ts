import { createStore } from 'zustand/vanilla';
import type { TimeOfDay } from './persistence';

/**
 * Pictures of the current city for the home screen, taken by the 3D engine once per
 * page load (see SceneRenderer.takePhotos). The engine writes them; React shows them.
 * They are data URLs (plain strings), so neither side depends on the other.
 */
export interface Photo {
  url: string;
  timeOfDay: TimeOfDay;
}

export interface PhotoState {
  ready: boolean;
  /** Views from round the city, for the background collage. */
  gallery: Photo[];
  /** One view at each time of day, for the time-of-day choices. */
  timeOfDay: Partial<Record<TimeOfDay, string>>;
  /** The beach at sunset, for Bayside's city card (none if the city has no beach). */
  beach: string | null;
}

export const photoStore = createStore<PhotoState>()(() => ({
  ready: false,
  gallery: [],
  timeOfDay: {},
  beach: null,
}));
