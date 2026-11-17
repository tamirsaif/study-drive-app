import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { environmentFor, luminance, overcastColor } from '../../src/render/weather';
import { TIME_OF_DAY, WEATHER } from '../../src/state/persistence';

const bright = (hex: string): number => luminance(new THREE.Color(hex));

describe('weather', () => {
  it('gives a valid environment for every time of day and weather', () => {
    for (const time of TIME_OF_DAY) {
      for (const weather of WEATHER) {
        const env = environmentFor(time, weather);
        const l = env.lighting;
        expect(l.fogNear).toBeLessThan(l.fogFar);
        // The camera must draw past the fog, or the city would end in a hard edge.
        expect(env.viewDistance).toBeGreaterThan(l.fogFar);
        for (const hex of [l.skyTop, l.skyHorizon, l.fogColor, l.hemiSky]) {
          expect(hex).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    }
  });

  it('clear weather leaves the time-of-day lighting as it is', () => {
    const env = environmentFor('afternoon', 'clear');
    expect(env.lighting.fogFar).toBe(900);
    expect(env.shadows).toBe(true);
    expect(env.rain).toBe(0);
  });

  it('rain is darker and wet; fog sees much less far', () => {
    for (const time of TIME_OF_DAY) {
      const clear = environmentFor(time, 'clear');
      const rain = environmentFor(time, 'rain');
      const fog = environmentFor(time, 'fog');
      expect(bright(rain.lighting.skyTop)).toBeLessThan(bright(clear.lighting.skyTop));
      expect(rain.lighting.sunIntensity).toBeLessThan(clear.lighting.sunIntensity);
      expect(rain.rain).toBe(1);
      expect(rain.wipers).toBe(true);
      expect(fog.lighting.fogFar).toBeLessThan(rain.lighting.fogFar);
      expect(fog.viewDistance).toBeLessThan(clear.viewDistance / 2);
    }
  });

  it('a neon city has every time of day, with long views and shadows by day', () => {
    for (const time of TIME_OF_DAY) {
      const classic = environmentFor(time, 'clear', 'classic');
      const neon = environmentFor(time, 'clear', 'neon');
      // The skyline must show from far away at any time of day.
      expect(neon.lighting.fogFar).toBeGreaterThanOrEqual(1400);
      if (time === 'night') {
        expect(neon.shadows).toBe(false);
      } else {
        // By day it's the same sun and sky as anywhere else.
        expect(neon.shadows).toBe(true);
        expect(neon.lighting.skyTop).toBe(classic.lighting.skyTop);
        expect(neon.lighting.sunIntensity).toBe(classic.lighting.sunIntensity);
        expect(neon.lighting.night).toBe(classic.lighting.night);
      }
    }
    expect(environmentFor('night', 'clear', 'neon').lighting.night).toBe(1);
  });

  it('greys a colour without brightening it', () => {
    const night = '#060b1a';
    expect(bright(overcastColor(night, 1, 1))).toBeCloseTo(bright(night), 3);
    expect(bright(overcastColor('#6f9fdc', 0.6, 0.7))).toBeLessThan(bright('#6f9fdc'));
  });
});
