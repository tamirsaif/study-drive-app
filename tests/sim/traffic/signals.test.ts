import { describe, expect, it } from 'vitest';
import {
  ALL_RED_TIME,
  buildSignalPlans,
  cycleLength,
  Signal,
  YELLOW_TIME,
  type LightColor,
} from '../../../src/sim/traffic/signals';
import { at } from '../../../src/sim/geometry';
import { cityFor } from '../cities';

const city = cityFor(7);
const plans = buildSignalPlans(city);
const DT = 0.2;

/** Colours of group 0 and group 1 over `seconds`, one entry per step. */
function run(signal: Signal, seconds: number, request?: (t: number) => 0 | 1 | null) {
  const out: Array<[LightColor, LightColor]> = [];
  const e0 = at(signal.plan.groups[0], 0);
  const e1 = at(signal.plan.groups[1], 0);
  for (let t = 0; t < seconds; t += DT) {
    const g = request?.(t);
    if (g !== undefined && g !== null) signal.request(g);
    signal.step(DT);
    out.push([signal.colorFor(e0), signal.colorFor(e1)]);
  }
  return out;
}

describe('traffic lights', () => {
  it('sit at the four-way arterial crossings, with two street directions each', () => {
    expect(plans.length).toBeGreaterThan(40);
    for (const plan of plans) {
      expect(plan.groups[0].length).toBeGreaterThan(0);
      expect(plan.groups[1].length).toBeGreaterThan(0);
      expect(plan.groups[0].length + plan.groups[1].length).toBe(
        at(city.graph.nodes, plan.node).inEdges.length,
      );
    }
  });

  it('never show green to both directions, and always pass through yellow and all red', () => {
    for (const plan of plans.slice(0, 10)) {
      const colors = run(new Signal(plan, 0), 3 * cycleLength(plan));
      for (const [a, b] of colors) expect(a === 'red' || b === 'red').toBe(true);
      // Every change away from green goes to yellow, and yellow always ends in red.
      for (let i = 1; i < colors.length; i++) {
        for (const k of [0, 1] as const) {
          const before = at(colors, i - 1)[k];
          const now = at(colors, i)[k];
          if (before === 'green' && now !== 'green') expect(now).toBe('yellow');
          if (before === 'yellow' && now !== 'yellow') expect(now).toBe('red');
          if (before === 'red' && now !== 'red') expect(now).toBe('green');
        }
      }
    }
  });

  it('keep their timing: green, yellow and all-red add up to the cycle', () => {
    const plan = at(plans, 0);
    const colors = run(new Signal(plan, plan.offset), cycleLength(plan));
    const count = (k: 0 | 1, c: LightColor) => colors.filter((x) => x[k] === c).length * DT;
    expect(count(0, 'green')).toBeCloseTo(plan.greens[0], 0);
    expect(count(1, 'green')).toBeCloseTo(plan.greens[1], 0);
    expect(count(0, 'yellow')).toBeCloseTo(YELLOW_TIME, 0);
    const allRed = colors.filter(([a, b]) => a === 'red' && b === 'red').length * DT;
    expect(allRed).toBeCloseTo(2 * ALL_RED_TIME, 0);
  });

  it('start green for group 0 at their offset: a green wave along the main street', () => {
    for (const plan of plans) {
      const signal = new Signal(plan, plan.offset + 0.01);
      expect(signal.colorFor(at(plan.groups[0], 0))).toBe('green');
    }
  });

  it('turn green for a requested direction within a yellow and an all red, and hold it', () => {
    for (const plan of plans.slice(0, 10)) {
      // Start in the middle of group 0's green and ask for group 1.
      const signal = new Signal(plan, plan.offset + plan.greens[0] / 2);
      const colors = run(signal, 60, () => 1);
      const firstGreen = colors.findIndex(([, b]) => b === 'green');
      expect(firstGreen * DT).toBeLessThanOrEqual(YELLOW_TIME + ALL_RED_TIME + DT);
      expect(colors.slice(firstGreen).every(([, b]) => b === 'green')).toBe(true);
    }
  });

  it('go back to their normal cycle once the request stops', () => {
    const plan = at(plans, 0);
    const signal = new Signal(plan, plan.offset);
    const colors = run(signal, 200, (t) => (t < 60 ? 1 : null));
    expect(colors.slice(400).some(([a]) => a === 'green')).toBe(true);
    expect(colors.slice(400).some(([, b]) => b === 'green')).toBe(true);
  });
});

describe('red time left (for pedestrians)', () => {
  it('counts down to the moment the light really turns green', () => {
    for (const plan of plans.slice(0, 10)) {
      const signal = new Signal(plan, 0);
      for (const group of [0, 1] as const) {
        const edge = at(plan.groups[group], 0);
        const check = new Signal(plan, 0);
        for (let t = 0; t < cycleLength(plan) * 2; t += DT) {
          const left = check.redTimeLeft(edge);
          const color = check.colorFor(edge);
          if (color !== 'red') {
            expect(left).toBe(0);
          } else {
            // Stepping forward by (just under) the time left, it's still red...
            const probe = new Signal(plan, 0);
            probe.syncTo(t + left - 0.3);
            expect(probe.colorFor(edge)).toBe('red');
            // ...and just after, it's green.
            probe.syncTo(t + left + 0.3);
            expect(probe.colorFor(edge)).toBe('green');
          }
          check.step(DT);
        }
      }
      expect(signal.redTimeLeft(-1)).toBe(0);
    }
  });
});
