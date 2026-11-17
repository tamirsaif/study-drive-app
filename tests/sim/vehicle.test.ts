import { describe, expect, it } from 'vitest';
import { angleDiff, at, distance, rectContains } from '../../src/sim/geometry';
import { Trip, STEP } from '../../src/sim/trip/trip';
import { poseAt, steeringWheelAngle, type VehiclePose } from '../../src/sim/vehicle/pose';
import { turnSignalAt, type TurnSignal } from '../../src/sim/vehicle/signals';
import { cityFor, SEEDS } from './cities';

interface Sample {
  time: number;
  s: number;
  pose: VehiclePose;
  signal: TurnSignal;
}

/** Drives a whole trip and records the pose and signal at every simulation step. */
function drive(
  citySeed: number,
  tripSeed: number,
  minutes: number,
): { trip: Trip; samples: Sample[] } {
  const trip = new Trip({
    city: cityFor(citySeed),
    duration: minutes * 60,
    preference: 'normal',
    seed: tripSeed,
  });
  const samples: Sample[] = [];
  while (trip.phase !== 'parked' && trip.time < minutes * 60 + 60) {
    trip.advanceTo(trip.time + STEP);
    const s = trip.distance;
    samples.push({
      time: trip.time,
      s,
      pose: poseAt(trip.route, s, trip.speed),
      signal: turnSignalAt(trip.route, s),
    });
  }
  return { trip, samples };
}

const runs = [1, 2, 3].map((seed) => drive(seed, seed * 13, 6));

describe('car pose', () => {
  it('moves continuously, with a smooth heading', () => {
    for (const { samples } of runs) {
      for (let k = 1; k < samples.length; k++) {
        const a = at(samples, k - 1);
        const b = at(samples, k);
        const moved = distance(a.pose.pos, b.pose.pos);
        expect(moved).toBeLessThanOrEqual(b.s - a.s + 0.05);
        // Even the tightest turn bends less than 0.35 rad per meter.
        const turned = Math.abs(angleDiff(a.pose.heading, b.pose.heading));
        expect(turned).toBeLessThanOrEqual(0.35 * (b.s - a.s) + 0.02);
      }
    }
  });

  it('turns the steering wheel the right way in every turn', () => {
    for (const { trip } of runs) {
      const route = trip.route;
      let checked = 0;
      route.segments.forEach((seg, i) => {
        if (seg.kind !== 'movement' || seg.turn === 'straight') return;
        const pose = poseAt(route, route.startOf(i) + seg.length / 2, 5);
        const wheel = steeringWheelAngle(pose.curvature);
        if (seg.turn === 'left') expect(wheel).toBeGreaterThan(0.3);
        else expect(wheel).toBeLessThan(-0.3);
        checked++;
      });
      expect(checked).toBeGreaterThan(3);
    }
  });

  it('keeps the wheel straight on straight roads', () => {
    for (const { trip } of runs) {
      const route = trip.route;
      route.segments.forEach((seg, i) => {
        if (seg.kind !== 'edge' || seg.length < 40 || seg.entryLane !== seg.exitLane) return;
        const pose = poseAt(route, route.startOf(i) + seg.length / 2, 8);
        expect(Math.abs(pose.curvature)).toBeLessThan(0.01);
      });
    }
  });

  it('holds the wheel steady through long highway bends, without twitching', () => {
    // Highway curves are chains of short straight pieces. The wheel must not jerk at
    // each joint: over any 2 m of a bend it moves only a little.
    let checked = 0;
    for (const seed of [1, 4]) {
      const city = cityFor(seed);
      const trip = new Trip({ city, duration: 1500, preference: 'preferHighways', seed });
      trip.advanceTo(10);
      const route = trip.route;
      route.segments.forEach((seg, i) => {
        if (seg.kind !== 'edge' || at(city.graph.edges, seg.ref).type !== 'highway') return;
        if (seg.length < 80) return;
        let last: number | null = null;
        for (let s = route.startOf(i) + 30; s < route.startOf(i) + seg.length - 30; s += 2) {
          const wheel = steeringWheelAngle(poseAt(route, s, 25).curvature);
          if (last !== null && Math.abs(wheel) > 0.05) {
            expect(Math.abs(wheel - last)).toBeLessThan(0.3);
            checked++;
          }
          last = wheel;
        }
      });
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('holds one steady wheel angle round the big highway corners, without rocking', () => {
    // Corners are arcs made of straight pieces. If the pieces were longer than the
    // steering's smoothing, the wheel would turn, straighten and turn again.
    const city = cityFor(4);
    const trip = new Trip({ city, duration: 1500, preference: 'preferHighways', seed: 4 });
    trip.advanceTo(10);
    const route = trip.route;
    let worst = 0;
    let checked = 0;
    route.segments.forEach((seg, i) => {
      if (seg.kind !== 'edge' || at(city.graph.edges, seg.ref).type !== 'highway') return;
      const wheel: number[] = [];
      for (let s = route.startOf(i) + 10; s < route.startOf(i) + seg.length - 10; s += 1) {
        wheel.push(steeringWheelAngle(poseAt(route, s, 25).curvature));
      }
      // Compare each angle with the average over the 21 m around it.
      for (let k = 10; k < wheel.length - 10; k++) {
        const mean = wheel.slice(k - 10, k + 11).reduce((a, b) => a + b, 0) / 21;
        worst = Math.max(worst, Math.abs((wheel[k] as number) - mean));
        if (Math.abs(mean) > 0.1) checked++;
      }
    });
    expect(checked).toBeGreaterThan(50);
    expect(worst).toBeLessThan(0.06);
  });

  it('parks square to the spot, at the curb and in a lot, and leaves square too', () => {
    const kinds = new Set<string>();
    for (let tripSeed = 1; tripSeed <= 12; tripSeed++) {
      const { trip } = drive(1, tripSeed, 2);
      const spot = trip.spot;
      if (!spot) throw new Error('trip never chose a spot');
      kinds.add(spot.approach ? 'lot' : 'curb');
      const parked = poseAt(trip.route, trip.distance, 0);
      expect(Math.abs(angleDiff(parked.heading, spot.heading))).toBeLessThan(0.01);
      const leaving = poseAt(trip.route, 0, 0);
      expect(Math.abs(angleDiff(leaving.heading, trip.startSpot.heading))).toBeLessThan(0.01);
    }
    expect(kinds).toEqual(new Set(['lot', 'curb']));
  });

  it('limits the steering wheel to about one and a half turns each way', () => {
    expect(steeringWheelAngle(10)).toBeCloseTo(3 * Math.PI);
    expect(steeringWheelAngle(-10)).toBeCloseTo(-3 * Math.PI);
    expect(steeringWheelAngle(0)).toBe(0);
  });
});

describe('turn signals', () => {
  it('signal left while pulling out and right while pulling in', () => {
    for (const { trip, samples } of runs) {
      expect(at(samples, 0).signal).toBe('left');
      const route = trip.route;
      // Into a curb spot or a lot's driveway: the first piece of the parking drive.
      const park = route.segments.findIndex((seg) => seg.kind === 'pullIn');
      expect(park).toBeGreaterThan(0);
      expect(turnSignalAt(route, route.startOf(park) + 1)).toBe('right');
    }
  });

  it('come on at least 3 seconds before every turn, pointing the right way', () => {
    for (const { trip, samples } of runs) {
      const route = trip.route;
      let checked = 0;
      route.segments.forEach((seg, i) => {
        if (seg.kind !== 'movement' || (seg.turn !== 'left' && seg.turn !== 'right')) return;
        const start = route.startOf(i);
        const reached = samples.find((x) => x.s >= start);
        if (!reached) return;
        const before = samples.filter((x) => x.time >= reached.time - 3 && x.time <= reached.time);
        for (const x of before) expect(x.signal).toBe(seg.turn);
        checked++;
      });
      expect(checked).toBeGreaterThan(3);
    }
  });

  it('stay off on long straight stretches', () => {
    for (const { trip, samples } of runs) {
      const route = trip.route;
      let checked = 0;
      for (const x of samples) {
        // Find the next turn (left or right) after this point.
        let next = -1;
        for (let i = route.indexAt(x.s); i < route.segments.length; i++) {
          const seg = at(route.segments, i);
          if ((seg.turn === 'left' || seg.turn === 'right') && route.startOf(i) > x.s) {
            next = i;
            break;
          }
        }
        const current = at(route.segments, route.indexAt(x.s));
        if (current.turn === 'left' || current.turn === 'right') continue;
        if (next < 0 || route.startOf(next) - x.s < 120) continue;
        if (route.nominalTimeBetween(x.s, route.startOf(next)) < 10) continue;
        expect(x.signal).toBeNull();
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
    }
  });
});

describe('buildings', () => {
  it.each(SEEDS.slice(0, 6))('stay inside their lots without overlapping (seed %s)', (seed) => {
    const city = cityFor(seed);
    expect(city.buildings.length).toBeGreaterThan(300);
    const byBlock = new Map<number, typeof city.buildings>();
    for (const b of city.buildings) {
      const block = at(city.blocks, b.blockId);
      expect(block.use).toBe('buildings');
      const f = b.footprint;
      for (const corner of [
        { x: f.minX, y: f.minY },
        { x: f.maxX, y: f.maxY },
      ]) {
        expect(rectContains(block.lot, corner)).toBe(true);
      }
      byBlock.set(b.blockId, [...(byBlock.get(b.blockId) ?? []), b]);
    }
    for (const list of byBlock.values()) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = at(list, i).footprint;
          const b = at(list, j).footprint;
          const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
          expect(overlap).toBe(false);
        }
      }
    }
  });

  it('keep towers and roof units on top of their building', () => {
    const city = cityFor(1);
    const inside = (a: { minX: number; maxX: number; minY: number; maxY: number }, b: typeof a) =>
      a.minX >= b.minX && a.maxX <= b.maxX && a.minY >= b.minY && a.maxY <= b.maxY;
    expect(city.buildings.some((b) => b.tower)).toBe(true);
    for (const b of city.buildings) {
      if (b.tower) expect(inside(b.tower.footprint, b.footprint)).toBe(true);
      const roof = b.tower?.footprint ?? b.footprint;
      for (const u of b.roofUnits) expect(inside(u, roof)).toBe(true);
      expect(b.roof === 'gable').toBe(b.district === 'suburban');
    }
  });

  it('are tall downtown and low in the suburbs', () => {
    const city = cityFor(1);
    const heights = (d: string) =>
      city.buildings.filter((b) => b.district === d).map((b) => b.height);
    expect(Math.min(...heights('downtown'))).toBeGreaterThanOrEqual(30);
    expect(Math.max(...heights('suburban'))).toBeLessThanOrEqual(8);
  });
});
