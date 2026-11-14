/**
 * Quality presets for the street lab. The page measures each one, so we learn what a
 * weak laptop can afford. Pure data.
 *
 * The biggest lever on a laptop GPU is the number of pixels shaded per frame, so the
 * presets mostly differ in resolution (pixel ratio) and in full-screen effects.
 */

export type QualityName = 'high' | 'medium' | 'low';
export type ReflectionMode = 'off' | 'fake' | 'ssr';

export interface QualityPreset {
  /** Upper limit on device pixels per CSS pixel (a 1080p screen at 1.5 renders 1.5× wider). */
  pixelRatio: number;
  /** Multisample anti-aliasing samples for the scene (0 = off). */
  msaa: number;
  /** Bloom resolution as a share of the screen (it's a blur, so it can be small). */
  bloomScale: number;
  /** Real lights that follow the car around (lamps and big signs nearby). */
  lights: number;
  /** Colour grading pass. */
  grading: boolean;
  /** 0 = as fast as the screen refreshes; 30 = low-power mode. */
  fpsCap: number;
}

export const QUALITY: Record<QualityName, QualityPreset> = {
  high: { pixelRatio: 1.5, msaa: 4, bloomScale: 0.5, lights: 8, grading: true, fpsCap: 0 },
  medium: { pixelRatio: 1, msaa: 2, bloomScale: 0.5, lights: 4, grading: true, fpsCap: 0 },
  low: { pixelRatio: 0.75, msaa: 0, bloomScale: 0.25, lights: 2, grading: false, fpsCap: 30 },
};

export const QUALITY_NAMES = Object.keys(QUALITY) as QualityName[];
export const REFLECTION_MODES: ReflectionMode[] = ['off', 'fake', 'ssr'];

/**
 * What shiny surfaces reflect: 'probe' is our own street rendered once at load;
 * 'hdri' is the downloaded night photo (only fetched when chosen).
 */
export type EnvironmentMode = 'probe' | 'hdri';
export const ENVIRONMENT_MODES: EnvironmentMode[] = ['probe', 'hdri'];
