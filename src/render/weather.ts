import * as THREE from 'three';
import type { CityLook } from '../state/cities';
import type { TimeOfDay, Weather } from '../state/persistence';
import { LIGHTING, NEON_NIGHT, type LightingPreset } from './environment';

/**
 * Weather on top of the time of day. Rather than a preset for every combination
 * (4 times × 3 weathers), each weather is a small set of adjustments applied to the
 * time-of-day lighting: rain at night is "night, but greyer, dimmer and wet".
 */
export interface WeatherPreset {
  /** 0 to 1: how far colours fade toward grey (an overcast sky has little colour). */
  overcast: number;
  /** Multiplier on sky and fog brightness. */
  skyDim: number;
  /** Multipliers on the sun and the soft ambient light. */
  sunScale: number;
  hemiScale: number;
  /** Multipliers on fog distances: lower means you see less far. */
  fogNearScale: number;
  fogFarScale: number;
  /** Clouds hide the sun, so there are no crisp shadows. */
  shadows: boolean;
  /** 0 to 1: falling rain and drops on the windshield. */
  rain: number;
  /** 0 to 1: how wet (dark and shiny) the roads look. */
  wet: number;
  wipers: boolean;
}

export const WEATHER_PRESETS: Record<Weather, WeatherPreset> = {
  clear: {
    overcast: 0,
    skyDim: 1,
    sunScale: 1,
    hemiScale: 1,
    fogNearScale: 1,
    fogFarScale: 1,
    shadows: true,
    rain: 0,
    wet: 0,
    wipers: false,
  },
  rain: {
    overcast: 0.65,
    skyDim: 0.72,
    sunScale: 0.25,
    hemiScale: 0.8,
    fogNearScale: 0.4,
    fogFarScale: 0.55,
    shadows: false,
    rain: 1,
    wet: 1,
    wipers: true,
  },
  fog: {
    overcast: 0.8,
    skyDim: 0.95,
    sunScale: 0.3,
    hemiScale: 1,
    fogNearScale: 0.05,
    fogFarScale: 0.2,
    shadows: false,
    rain: 0,
    wet: 0.3,
    wipers: false,
  },
};

/** Everything the scene needs for one time of day and weather. */
export interface Environment {
  lighting: LightingPreset;
  shadows: boolean;
  rain: number;
  wet: number;
  wipers: boolean;
  /** The camera draws nothing beyond this (m): just past the fog, which hides the cut. */
  viewDistance: number;
}

/** How far past full fog the camera still draws (m), so nothing pops at the fog edge. */
const VIEW_MARGIN = 60;

export function environmentFor(
  timeOfDay: TimeOfDay,
  weather: Weather,
  look: CityLook = 'classic',
): Environment {
  const base = look === 'neon' ? neonCityLighting(timeOfDay) : LIGHTING[timeOfDay];
  const w = WEATHER_PRESETS[weather];
  const fogColor = overcastColor(base.fogColor, w.overcast, w.skyDim);
  const fogFar = base.fogFar * w.fogFarScale;
  const lighting: LightingPreset = {
    ...base,
    skyTop: overcastColor(base.skyTop, w.overcast, w.skyDim),
    // Under cloud the horizon *is* the fog: the sky then meets the fogged-out ground
    // without a seam where the camera stops drawing.
    skyHorizon: w.overcast > 0 ? fogColor : base.skyHorizon,
    fogColor,
    fogNear: base.fogNear * w.fogNearScale,
    fogFar,
    sunIntensity: base.sunIntensity * w.sunScale,
    hemiSky: overcastColor(base.hemiSky, w.overcast, 1),
    hemiIntensity: base.hemiIntensity * w.hemiScale,
  };
  return {
    lighting,
    // Moonlight is too faint for shadows to show among the lamps and neon, so a neon
    // city's night skips the shadow pass and spends that time on the long view instead.
    shadows: w.shadows && !(look === 'neon' && timeOfDay === 'night'),
    rain: w.rain,
    wet: w.wet,
    wipers: w.wipers,
    viewDistance: fogFar + VIEW_MARGIN,
  };
}

/**
 * How far a neon city's haze lets you see by day (m). A little less than at night
 * (1700 m): by day the sun's shadows cost an extra pass over the scene, and the
 * shorter view pays for it while still showing the skyline from the bridge.
 */
const NEON_DAY_VIEW = 1400;

/**
 * A neon city's lighting. Night has its own preset. By day it uses the usual
 * time-of-day lighting with thinner haze, so the skyline still shows from far off.
 */
function neonCityLighting(timeOfDay: TimeOfDay): LightingPreset {
  if (timeOfDay === 'night') return NEON_NIGHT;
  const day = LIGHTING[timeOfDay];
  return {
    ...day,
    fogNear: Math.max(day.fogNear, NEON_NIGHT.fogNear),
    fogFar: Math.max(day.fogFar, NEON_DAY_VIEW),
  };
}

/**
 * Fades a colour toward a grey of the same brightness, then dims it. Mixing toward
 * one fixed grey would brighten the night sky; matching brightness keeps the mood.
 */
export function overcastColor(hex: string, amount: number, dim: number): string {
  const c = new THREE.Color(hex);
  const grey = luminance(c);
  c.lerp(new THREE.Color(grey, grey, grey * 1.04), amount).multiplyScalar(dim);
  return `#${c.getHexString()}`;
}

/** Perceived brightness of a colour (Rec. 709 weights), 0 to 1. */
export function luminance(c: THREE.Color): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}
