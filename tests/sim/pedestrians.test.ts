import { describe, expect, it } from 'vitest';
import { baysideCity } from '../../src/sim/city/presets/bayside';
import type { City } from '../../src/sim/city/generateCity';
import { angleDiff, at, fromHeading, type Vec2 } from '../../src/sim/geometry';
import { distanceToPaths } from '../../src/sim/city/parkPaths';
import { buildSidewalks, ringPoint, sidesOf } from '../../src/sim/pedestrians/network';
import { MAX_WALKERS, PedestrianWorld, type Walker } from '../../src/sim/pedestrians/walkers';
import { SIDEWALK_WIDTH } from '../../src/sim/roads/profiles';
import { createRng } from '../../src/sim/rng';
import { STEP, Trip } from '../../src/sim/trip/trip';
import { cityFor } from './cities';

const CAR_HALF_LENGTH = 2.4;
const CAR_HALF_WIDTH = 1;
/** Whole trips with every person checked each step: slow on CI machines. */
const TRIP_TEST = { timeout: 30_000 };
/** A person's body radius, for the "never touched by a car" check (m). */
const BODY = 0.3;

/** Is person p inside (or touching) a car at `pos`, facing `heading`? */
function touches(p: Vec2, pos: Vec2, heading: number): boolean {
  const f = fromHeading(heading);
  const dx = p.x - pos.x;
  const dy = p.y - pos.y;
  const along = dx * f.x + dy * f.y;
  const side = -dx * f.y + dy * f.x;
  return Math.abs(along) < CAR_HALF_LENGTH + BODY && Math.abs(side) < CAR_HALF_WIDTH + BODY;
}

/** On the sidewalk ring of some block (between the lot edge and the curb)? */
function onSidewalk(city: City, p: Vec2): boolean {
  return city.blocks.some((b) => {
    const r = b.lot;
    const m = SIDEWALK_WIDTH + 0.05;
    const inOuter = p.x > r.minX - m && p.x < r.maxX + m && p.y > r.minY - m && p.y < r.maxY + m;
    const inLot =
      p.x > r.minX + 0.05 && p.x < r.maxX - 0.05 && p.y > r.minY + 0.05 && p.y < r.maxY - 0.05;
    return inOuter && !inLot;
  });
}

interface Watch {
  maxActive: number;
  crossings: number;
  sidewalkErrors: string[];
  /** People seen on park paths. */
  inParks: number;
  touches: string[];
  greenCrossings: string[];
}

/** Runs a trip with busy sidewalks and checks every person at every step. */
function watchTrip(city: City, seed: number, minutes: number): Watch {
  const trip = new Trip({
    city,
    duration: minutes * 60,
    preference: 'normal',
    seed,
    traffic: 'heavy',
    pedestrians: 1.5,
  });
  const world = trip.traffic!;
  const people = world.people!;
  const watch: Watch = {
    maxActive: 0,
    crossings: 0,
    sidewalkErrors: [],
    inParks: 0,
    touches: [],
    greenCrossings: [],
  };
  const crossing = new Set<number>();
  let step = 0;
  for (let t = STEP; trip.phase !== 'parked' && t < minutes * 60 + 60; t += STEP) {
    trip.advanceTo(t);
    step++;
    watch.maxActive = Math.max(watch.maxActive, people.activeCount);
    const player = trip.route.sample(trip.distance);
    for (const w of people.walkers) {
      if (!w.active) {
        crossing.delete(w.id);
        continue;
      }
      if (w.state === 'cross') {
        if (!crossing.has(w.id)) watch.crossings++;
        crossing.add(w.id);
      } else {
        crossing.delete(w.id);
      }
      // Where people walk is checked once a second (it's the slow check).
      if (step % 5 === 0) checkWalker(city, people, w, t, watch);
      const onRoad = w.height < 0.05;
      if (!onRoad) continue;
      if (touches(w.pos, player.pos, player.heading))
        watch.touches.push(`player at ${t.toFixed(1)}`);
      for (const car of world.cars) {
        if (!car.active) continue;
        const pose = world.carPose(car, 1);
        if (touches(w.pos, pose.pos, pose.heading))
          watch.touches.push(`car ${car.id} at ${t.toFixed(1)}`);
      }
      if (w.state === 'cross') {
        const c = at(people.network.crossings, w.crossing);
        const signal = world.signalOf(c.node);
        if (signal && signal.colorFor(c.edge) === 'green') {
          watch.greenCrossings.push(`walker ${w.id} at ${t.toFixed(1)}`);
        }
      }
    }
  }
  expect(Math.abs((trip.arrivalTime ?? Infinity) - minutes * 60)).toBeLessThanOrEqual(2);
  return watch;
}

function checkWalker(
  city: City,
  people: PedestrianWorld,
  w: Walker,
  t: number,
  watch: Watch,
): void {
  const crossingNow = w.state === 'cross' || w.legKind === 'toCurb' || w.legKind === 'fromCurb';
  if (crossingNow || w.legKind === 'back' || w.state === 'wait') {
    const c = people.network.crossings[w.crossing >= 0 ? w.crossing : w.lastCrossing];
    if (!c) return;
    // Between the curbs, people stay on the zebra.
    const along = (w.pos.x - c.center.x) * c.along.x + (w.pos.y - c.center.y) * c.along.y;
    if (Math.abs(along) > 1.6 && w.height < 0.1) {
      watch.sidewalkErrors.push(`walker ${w.id} off the zebra at ${t.toFixed(1)}`);
    }
    return;
  }
  // In a park: on its paths (or still on the sidewalk, turning in or out).
  if (w.park >= 0) {
    const park = at(people.network.parks, w.park);
    watch.inParks++;
    if (onSidewalk(city, w.pos) || distanceToPaths(park, w.pos) <= park.width / 2 + 0.05) return;
    watch.sidewalkErrors.push(`walker ${w.id} (${w.legKind}) off the park path at ${t.toFixed(1)}`);
    return;
  }
  if (!onSidewalk(city, w.pos)) {
    watch.sidewalkErrors.push(`walker ${w.id} (${w.legKind}) off the sidewalk at ${t.toFixed(1)}`);
  }
}

describe('sidewalk network', () => {
  for (const [name, city] of [
    ['random city', cityFor(3)],
    ['Bayside', baysideCity()],
  ] as const) {
    it(`joins blocks with crossings at every junction (${name})`, () => {
      const net = buildSidewalks(city);
      expect(net.rings).toHaveLength(city.blocks.length);
      expect(net.crossings.length).toBeGreaterThan(40);
      for (const c of net.crossings) {
        const [a, b] = c.ends;
        expect(a.ring).not.toBe(b.ring);
        // The curb spots are just off the road, on opposite sides.
        const span = Math.hypot(a.curb.x - b.curb.x, a.curb.y - b.curb.y);
        expect(span).toBeGreaterThan(2 * c.halfRoad);
        expect(span).toBeLessThan(2 * c.halfRoad + 1.5);
        expect(c.movements.length).toBeGreaterThan(0);
        for (const end of c.ends) {
          const side = at(sidesOf(at(net.rings, end.ring).lot), end.side);
          const p = ringPoint(side, end.t, SIDEWALK_WIDTH / 2);
          expect(Math.hypot(p.x - end.curb.x, p.y - end.curb.y)).toBeLessThan(2.5);
        }
      }
    });
  }
});

describe('pedestrians', () => {
  it('fill the sidewalks near the player, up to the pool size', TRIP_TEST, () => {
    const watch = watchTrip(cityFor(3), 11, 4);
    expect(watch.maxActive).toBeGreaterThan(30);
    expect(watch.maxActive).toBeLessThanOrEqual(MAX_WALKERS);
    expect(watch.crossings).toBeGreaterThan(20);
  });

  for (const [name, city, seed] of [
    ['a random city', cityFor(5), 21],
    ['Bayside', baysideCity(), 4],
  ] as const) {
    it(
      `stay on sidewalks and zebras, cross only on red, and are never touched (${name})`,
      TRIP_TEST,
      () => {
        const watch = watchTrip(city, seed, 5);
        expect(watch.crossings).toBeGreaterThan(20);
        expect(watch.sidewalkErrors.slice(0, 5)).toEqual([]);
        expect(watch.touches.slice(0, 5)).toEqual([]);
        expect(watch.greenCrossings.slice(0, 5)).toEqual([]);
      },
    );
  }

  it('are the same every time for the same seed', () => {
    const run = (): string => {
      const trip = new Trip({
        city: cityFor(3),
        duration: 300,
        preference: 'normal',
        seed: 9,
        traffic: 'light',
        pedestrians: 1,
      });
      trip.advanceTo(120);
      return trip
        .traffic!.people!.walkers.filter((w) => w.active)
        .map((w) => `${w.look}:${w.pos.x.toFixed(3)},${w.pos.y.toFixed(3)}`)
        .join(' ');
    };
    expect(run()).toBe(run());
  });

  it('leave the streets empty when switched off', () => {
    const trip = new Trip({
      city: cityFor(3),
      duration: 300,
      preference: 'normal',
      seed: 1,
      traffic: 'light',
    });
    expect(trip.traffic!.people).toBeNull();
  });

  it('walk naturally: face where they go, turn smoothly and never jump', () => {
    const people = new PedestrianWorld(cityFor(3), 1.5, createRng('natural'));
    // Some crossings never clear, so people also give up and walk on.
    const gate = { crossingClear: (c: { id: number }) => c.id % 3 !== 0 };
    const was = new Map<number, Vec2>();
    const errors: string[] = [];
    let worstFacing = 0;
    let moves = 0;
    for (let i = 0; i < 4000; i++) {
      people.step(STEP, { x: 0, y: 0 }, 0, gate);
      for (const w of people.walkers) {
        const before = was.get(w.id);
        if (!w.active) {
          was.delete(w.id);
          continue;
        }
        was.set(w.id, w.pos);
        if (!before || before !== w.prevPos) continue; // just appeared
        const dx = w.pos.x - w.prevPos.x;
        const dy = w.pos.y - w.prevPos.y;
        const moved = Math.hypot(dx, dy);
        if (moved > 1.7 * STEP + 1e-3) errors.push(`walker ${w.id} jumped ${moved.toFixed(2)} m`);
        const turned = Math.abs(angleDiff(w.prevHeading, w.heading));
        if (turned > 3.3 * STEP) errors.push(`walker ${w.id} spun ${turned.toFixed(2)} rad`);
        if (moved < 0.1 * STEP) continue;
        moves++;
        const midHeading = w.prevHeading + angleDiff(w.prevHeading, w.heading) / 2;
        const off = Math.abs(angleDiff(Math.atan2(dy, dx), midHeading));
        worstFacing = Math.max(worstFacing, off);
        // Walking along: facing roughly where you go. Pivoting: a small shuffle at most,
        // and never backwards.
        if (off > (w.speed > 0.3 ? 1 : 1.6)) {
          errors.push(`walker ${w.id} (${w.legKind}) walking ${off.toFixed(2)} rad off`);
        }
      }
    }
    expect(moves).toBeGreaterThan(10_000);
    expect(errors.slice(0, 5)).toEqual([]);
    expect(worstFacing).toBeLessThan(1.6);
  });

  it('works on its own with any crossing gate', () => {
    const people = new PedestrianWorld(cityFor(3), 1, createRng('alone'));
    const gate = { crossingClear: () => true };
    for (let i = 0; i < 600; i++) people.step(STEP, { x: 0, y: 0 }, 0, gate);
    expect(people.activeCount).toBeGreaterThan(10);
  });
});
