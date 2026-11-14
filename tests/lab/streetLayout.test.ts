import { describe, expect, it } from 'vitest';
import type { Rect } from '../../src/sim/geometry';
import {
  BUILDING_LINE,
  buildStreetLayout,
  footprint,
  SIGN_NAMES,
  STREET,
} from '../../src/lab/street/layout';
import { BUILDINGS } from '../../src/lab/street/models';

const layout = buildStreetLayout();
const overlaps = (a: Rect, b: Rect, margin = 0): boolean =>
  a.minX < b.maxX - margin &&
  b.minX < a.maxX - margin &&
  a.minY < b.maxY - margin &&
  b.minY < a.maxY - margin;

/** The road and sidewalks of the main street and both cross streets. */
const streets: Rect[] = [
  { minX: -STREET.halfLength, maxX: STREET.halfLength, minY: -BUILDING_LINE, maxY: BUILDING_LINE },
  ...STREET.crossStreets.map((x) => ({
    minX: x - STREET.crossHalfWidth - STREET.sidewalkWidth,
    maxX: x + STREET.crossHalfWidth + STREET.sidewalkWidth,
    minY: -STREET.crossLength,
    maxY: STREET.crossLength,
  })),
];

describe('night street layout', () => {
  it('is the same every time for the same seed', () => {
    expect(buildStreetLayout()).toEqual(layout);
    expect(buildStreetLayout('other')).not.toEqual(layout);
  });

  it('lines both sides with a varied mix of buildings', () => {
    expect(layout.buildings.length).toBeGreaterThanOrEqual(40);
    const models = new Set(layout.buildings.map((b) => b.model));
    expect(models.size).toBe(BUILDINGS.length);
    expect(layout.buildings.some((b) => b.pos.y > 0)).toBe(true);
    expect(layout.buildings.some((b) => b.pos.y < 0)).toBe(true);
  });

  it('never puts a building on a street or inside another building', () => {
    const rects = layout.buildings.map(footprint);
    for (const [i, r] of rects.entries()) {
      for (const street of streets) expect(overlaps(r, street, 0.01)).toBe(false);
      for (const other of rects.slice(i + 1)) expect(overlaps(r, other, 0.01)).toBe(false);
    }
  });

  it('turns every building front toward its street', () => {
    for (const b of layout.buildings) {
      const toward = { x: Math.cos(b.facing), y: Math.sin(b.facing) };
      // One step forward from the front is closer to a street centre line.
      const ahead = { x: b.pos.x + toward.x, y: b.pos.y + toward.y };
      const distance = (p: { x: number; y: number }) =>
        Math.min(Math.abs(p.y), ...STREET.crossStreets.map((x) => Math.abs(p.x - x)));
      expect(distance(ahead)).toBeLessThan(distance(b.pos));
    }
  });

  it('has plenty of neon, with valid names and colours', () => {
    expect(layout.signs.length).toBeGreaterThan(60);
    for (const sign of layout.signs) {
      expect(SIGN_NAMES[sign.label]).toBeDefined();
      expect(sign.base).toBeGreaterThan(3);
      expect(sign.phase).toBeGreaterThanOrEqual(0);
      expect(sign.phase).toBeLessThan(1);
    }
  });

  it('keeps lamps on the curb and out of the intersections', () => {
    const lamps = layout.props.filter((p) => p.kind === 'lamp');
    expect(lamps.length).toBeGreaterThan(20);
    for (const lamp of lamps) {
      const onMain = Math.abs(Math.abs(lamp.pos.y) - (STREET.roadHalfWidth + 0.6)) < 1e-9;
      if (onMain) {
        for (const x of STREET.crossStreets) {
          expect(Math.abs(lamp.pos.x - x)).toBeGreaterThan(
            STREET.crossHalfWidth + STREET.sidewalkWidth,
          );
        }
      }
    }
  });

  it('keeps the skyline far away from the street', () => {
    expect(layout.skyline.length).toBeGreaterThan(100);
    for (const block of layout.skyline) {
      expect(
        Math.abs(block.center.y) >= 200 || Math.abs(block.center.x) >= STREET.halfLength + 60,
      ).toBe(true);
    }
  });
});
