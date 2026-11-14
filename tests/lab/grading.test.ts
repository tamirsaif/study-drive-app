import { describe, expect, it } from 'vitest';
import { grade, gradeLut } from '../../src/lab/street/grading';

describe('night colour grade', () => {
  it('stays in range and keeps black black and white white', () => {
    expect(grade([0, 0, 0]).every((c) => c >= 0 && c < 0.03)).toBe(true);
    expect(grade([1, 1, 1]).every((c) => c > 0.97 && c <= 1)).toBe(true);
  });

  it('tints shadows teal and highlights magenta, without big shifts', () => {
    const [sr, , sb] = grade([0.15, 0.15, 0.15]);
    expect(sb).toBeGreaterThan(sr);
    const [hr, hg] = grade([0.8, 0.8, 0.8]);
    expect(hr).toBeGreaterThan(hg);
    const mid = grade([0.5, 0.5, 0.5]);
    for (const c of mid) expect(Math.abs(c - 0.5)).toBeLessThan(0.06);
  });

  it('never reverses brightness order (no banding or inverted greys)', () => {
    let last = -1;
    for (let v = 0; v <= 1; v += 0.01) {
      const [r, g, b] = grade([v, v, v]);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      expect(luma).toBeGreaterThanOrEqual(last - 1e-9);
      last = luma;
    }
  });

  it('strength 0 changes nothing', () => {
    expect(grade([0.3, 0.6, 0.9], 0)).toEqual([0.3, 0.6, 0.9]);
  });

  it('fills a whole 3D table, red fastest', () => {
    const size = 8;
    const lut = gradeLut(size);
    expect(lut.length).toBe(size ** 3 * 4);
    // Entry 1 is one step up in red only.
    expect(lut[4]).toBeGreaterThan(lut[0] as number);
    expect(lut[3]).toBe(255);
  });
});
