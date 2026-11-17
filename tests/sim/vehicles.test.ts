import { describe, expect, it } from 'vitest';
import { createRng } from '../../src/sim/rng';
import { CAR_LENGTH } from '../../src/sim/traffic/tracks';
import { CAR_MODELS, carStyleFromRoll, PAINT_NAMES, PAINTS } from '../../src/sim/vehicles/catalog';

describe('car catalog', () => {
  it('has real-world sizes that the traffic spacing can cope with', () => {
    for (const m of CAR_MODELS) {
      expect(m.length).toBeGreaterThan(3.8);
      // Traffic keeps gaps for a CAR_LENGTH car; a longer one must not close the gap.
      expect(m.length).toBeLessThan(CAR_LENGTH + 1);
      expect(m.width).toBeGreaterThan(1.6);
      expect(m.width).toBeLessThan(2.05);
      expect(m.height).toBeGreaterThan(1.2);
      expect(m.height).toBeLessThan(2.4);
    }
  });

  it('gives every type at least one paint, all of them real colours', () => {
    for (const m of CAR_MODELS) {
      const names = Object.keys(m.paints);
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) expect(PAINT_NAMES).toContain(name);
    }
    for (const hex of Object.values(PAINTS)) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('always returns a valid type and a paint that type comes in', () => {
    for (const roll of [0, 0.000001, 0.25, 0.5, 0.999999, 1, -1, 2]) {
      const style = carStyleFromRoll(roll);
      const model = CAR_MODELS[style.model];
      expect(model).toBeDefined();
      expect(model?.paints[PAINT_NAMES[style.paint] as never]).toBeGreaterThan(0);
    }
  });

  it('is the same car for the same roll', () => {
    expect(carStyleFromRoll(0.4321)).toEqual(carStyleFromRoll(0.4321));
  });

  it('mixes types by their share, with a variety of colours', () => {
    const rng = createRng('car-mix');
    const n = 20000;
    const byModel = CAR_MODELS.map(() => 0);
    const paints = new Set<number>();
    const taxiPaints = new Set<number>();
    for (let i = 0; i < n; i++) {
      const style = carStyleFromRoll(rng.float());
      byModel[style.model] = (byModel[style.model] ?? 0) + 1;
      paints.add(style.paint);
      if (CAR_MODELS[style.model]?.kind === 'taxi') taxiPaints.add(style.paint);
    }
    const total = CAR_MODELS.reduce((sum, m) => sum + m.share, 0);
    CAR_MODELS.forEach((m, i) => {
      expect((byModel[i] ?? 0) / n).toBeCloseTo(m.share / total, 1);
    });
    expect(paints.size).toBe(PAINT_NAMES.length);
    // Taxis are always yellow.
    expect([...taxiPaints]).toEqual([PAINT_NAMES.indexOf('yellow')]);
  });
});
