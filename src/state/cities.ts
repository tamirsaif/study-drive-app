import type { Settings } from './persistence';

/**
 * How a city is shown, on top of its map. A random city or one from the map editor
 * uses the classic look; a ready-made city can bring its own look (Bayside has long,
 * clear views and neon after dark) and may fix some settings if it needs to.
 */

/** 'classic': the stylized looks. 'neon': far views by day, a hazy neon city by night. */
export type CityLook = 'classic' | 'neon';

export interface CityStyle {
  look: CityLook;
  /** Settings this city decides for itself; the setup screen shows them locked. */
  fixedSettings: Partial<Settings>;
}

export const CLASSIC_STYLE: CityStyle = { look: 'classic', fixedSettings: {} };

/** Bayside works at every time of day, so it fixes nothing. */
export const BAYSIDE_STYLE: CityStyle = { look: 'neon', fixedSettings: {} };
