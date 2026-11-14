import { describe, expect, it } from 'vitest';
import { desiredGap, followingAccel, idmAccel, type IdmParams } from '../../../src/sim/traffic/idm';

const p: IdmParams = { maxAccel: 1.2, comfortDecel: 1.6, headway: 1.5, minGap: 2.5 };

describe('IDM', () => {
  it('accelerates fully from rest on an empty road and settles at the preferred speed', () => {
    expect(idmAccel(0, 14, Infinity, 0, p)).toBeCloseTo(1.2);
    expect(idmAccel(14, 14, Infinity, 0, p)).toBeCloseTo(0);
    expect(idmAccel(16, 14, Infinity, 0, p)).toBeLessThan(0);
  });

  it('wants a bigger gap when faster or closing in', () => {
    expect(desiredGap(0, 0, p)).toBe(2.5);
    expect(desiredGap(10, 0, p)).toBeCloseTo(2.5 + 15);
    expect(desiredGap(10, 5, p)).toBeGreaterThan(desiredGap(10, 0, p));
    // Pulling away never shrinks the gap below standstill distance plus headway.
    expect(desiredGap(10, -20, p)).toBe(2.5);
  });

  it('comes to a stop behind a stopped car without touching it', () => {
    let v = 13;
    let gap = 120;
    let hardest = 0;
    for (let t = 0; t < 60; t += 0.2) {
      const a = idmAccel(v, 14, gap, 0, p);
      hardest = Math.min(hardest, a);
      const next = Math.max(0, v + a * 0.2);
      gap -= ((v + next) / 2) * 0.2;
      v = next;
    }
    expect(v).toBeLessThan(0.05);
    expect(gap).toBeGreaterThan(p.minGap * 0.8);
    expect(gap).toBeLessThan(p.minGap * 1.5);
    expect(hardest).toBeGreaterThan(-3);
  });

  it('following alone allows full acceleration with a big gap and brakes when close', () => {
    expect(followingAccel(10, Infinity, 0, p)).toBe(1.2);
    expect(followingAccel(10, 200, 10, p)).toBeGreaterThan(1.1);
    expect(followingAccel(10, 10, 5, p)).toBeLessThan(-1);
  });
});
