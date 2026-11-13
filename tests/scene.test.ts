import { describe, expect, it } from 'vitest';
import { cubeAngleAt } from '../src/render/scene';

describe('cubeAngleAt', () => {
  it('starts at zero', () => {
    expect(cubeAngleAt(0)).toBe(0);
  });

  it('turns at a steady rate per second of real time', () => {
    expect(cubeAngleAt(2)).toBeCloseTo(cubeAngleAt(1) * 2);
  });

  it('stays within one full turn', () => {
    const angle = cubeAngleAt(10_000);
    expect(angle).toBeGreaterThanOrEqual(0);
    expect(angle).toBeLessThan(Math.PI * 2);
  });
});
