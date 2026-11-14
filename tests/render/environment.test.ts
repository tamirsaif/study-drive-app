import { describe, expect, it } from 'vitest';
import { LIGHTING, sunDirection } from '../../src/render/environment';
import { TIME_OF_DAY } from '../../src/state/persistence';

describe('time-of-day lighting', () => {
  it('has a complete, sensible preset for every time of day', () => {
    for (const time of TIME_OF_DAY) {
      const p = LIGHTING[time];
      expect(p).toBeDefined();
      expect(p.fogNear).toBeLessThan(p.fogFar);
      expect(p.night).toBeGreaterThanOrEqual(0);
      expect(p.night).toBeLessThanOrEqual(1);
      expect(sunDirection(p).y).toBeGreaterThan(0);
      expect(sunDirection(p).length()).toBeCloseTo(1);
    }
  });

  it('is dark only at night and dusk', () => {
    expect(LIGHTING.afternoon.night).toBe(0);
    expect(LIGHTING.morning.night).toBe(0);
    expect(LIGHTING.night.night).toBe(1);
    expect(LIGHTING.sunset.night).toBeGreaterThan(0);
  });
});
