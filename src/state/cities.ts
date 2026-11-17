import type { Settings } from './persistence';

/**
 * How a city is shown, on top of its map. A random city or one from the map editor
 * uses the classic look at any time of day; a ready-made city can bring its own look
 * and fix some settings (Bayside is built for night).
 */

/** 'classic': the stylized day-to-night looks. 'neonNight': hazy neon night, far views. */
export type CityLook = 'classic' | 'neonNight';

export interface CityStyle {
  look: CityLook;
  /** Settings this city decides for itself; the setup screen shows them locked. */
  fixedSettings: Partial<Settings>;
}

export const CLASSIC_STYLE: CityStyle = { look: 'classic', fixedSettings: {} };

export const BAYSIDE_STYLE: CityStyle = {
  look: 'neonNight',
  fixedSettings: { timeOfDay: 'night' },
};
