import { describe, expect, it } from 'vitest';
import { formatClock, formatDuration, formatKm } from '../../src/lib/format';

describe('formatting', () => {
  it('shows a countdown clock', () => {
    expect(formatClock(7)).toBe('0:07');
    expect(formatClock(23 * 60 + 14)).toBe('23:14');
    expect(formatClock(3725)).toBe('1:02:05');
  });

  it('rounds up, so 0:00 shows only when the time is really up', () => {
    expect(formatClock(0.4)).toBe('0:01');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(-5)).toBe('0:00');
  });

  it('shows friendly durations and distances', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(25 * 60)).toBe('25 min');
    expect(formatDuration(65 * 60)).toBe('1 h 05 min');
    expect(formatKm(12_345)).toBe('12.3 km');
  });
});
