import { describe, expect, it } from 'vitest';
import { DriveLoop, LOOP } from '../../src/lab/street/driveLoop';

const loop = new DriveLoop();

describe('street lab drive loop', () => {
  it('is a closed lap of the expected length', () => {
    const expected = 4 * LOOP.turnX + 2 * Math.PI * LOOP.laneOffset;
    expect(loop.length).toBeGreaterThan(expected - 1);
    expect(loop.length).toBeLessThan(expected + 1);
    const start = loop.poseAt(0).pos;
    const end = loop.poseAt(loop.period - 1e-6).pos;
    expect(Math.hypot(start.x - end.x, start.y - end.y)).toBeLessThan(0.05);
  });

  it('follows the real clock: the same time always gives the same place', () => {
    expect(loop.distanceAt(37.25)).toBe(loop.distanceAt(37.25));
    expect(loop.distanceAt(37.25 + 2 * loop.period)).toBeCloseTo(loop.distanceAt(37.25), 6);
  });

  it('drives calmly: no hard braking, sharp turns or stops', () => {
    for (let s = 0; s < loop.length; s += 0.5) {
      const v = loop.speedAt(s);
      expect(v).toBeGreaterThan(2);
      expect(v).toBeLessThanOrEqual(LOOP.cruise + 1e-9);
      expect(Math.abs(loop.accelAt(s))).toBeLessThan(LOOP.accel * 1.05);
    }
    for (let t = 0; t < loop.period; t += 0.25) {
      const pose = loop.poseAt(t);
      expect(Math.abs(pose.speed * pose.speed * pose.curvature)).toBeLessThan(1.6);
    }
  });

  it('moves forward smoothly with no jumps, even across the end of the lap', () => {
    let last = loop.poseAt(-0.1).pos;
    for (let t = 0; t < loop.period + 1; t += 0.1) {
      const pos = loop.poseAt(t).pos;
      const step = Math.hypot(pos.x - last.x, pos.y - last.y);
      expect(step).toBeLessThan(LOOP.cruise * 0.1 + 0.05);
      last = pos;
    }
  });

  it('keeps cars that are a time gap apart a safe distance apart', () => {
    const gap = loop.period / 16;
    for (let t = 0; t < loop.period; t += 0.5) {
      const a = loop.poseAt(t).pos;
      const b = loop.poseAt(t - gap).pos;
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(10);
    }
  });
});
