import { describe, expect, it } from 'vitest';
import {
  angleDiff,
  offsetPolyline,
  pointAlong,
  polylineLength,
  slicePolyline,
  vec,
} from '../../src/sim/geometry';

describe('geometry', () => {
  const lShape = [vec(0, 0), vec(10, 0), vec(10, 10)];

  it('measures polylines', () => {
    expect(polylineLength(lShape)).toBe(20);
  });

  it('finds points along a polyline', () => {
    expect(pointAlong(lShape, 15).pos).toEqual(vec(10, 5));
    expect(pointAlong(lShape, 15).dir).toEqual(vec(0, 1));
  });

  it('slices a polyline by distance', () => {
    const part = slicePolyline(lShape, 5, 15);
    expect(part).toEqual([vec(5, 0), vec(10, 0), vec(10, 5)]);
    expect(polylineLength(part)).toBeCloseTo(10);
  });

  it('offsets to the right of travel, keeping the distance at bends', () => {
    // Heading east then north: the right side is south, then east.
    const shifted = offsetPolyline(lShape, 2);
    expect(shifted[0]).toEqual(vec(0, -2));
    expect(shifted[1]?.x).toBeCloseTo(12);
    expect(shifted[1]?.y).toBeCloseTo(-2);
    expect(shifted[2]).toEqual(vec(12, 10));
  });

  it('measures signed angles the short way round', () => {
    expect(angleDiff(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(angleDiff(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2);
  });
});
