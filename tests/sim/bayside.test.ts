import { describe, expect, it } from 'vitest';
import { checkPlan } from '../../src/sim/city/planCheck';
import { BAYSIDE_CONFIG, BAYSIDE_PLAN, baysideCity } from '../../src/sim/city/presets/bayside';
import { generateCityFromPlan } from '../../src/sim/city/generateCity';
import { RoadIndex } from '../../src/sim/city/scenery/roadIndex';
import { surfaceAt, waterlineY } from '../../src/sim/city/scenery/terrain';
import { at, pointAlong, rectContains, type Rect } from '../../src/sim/geometry';
import { SIDEWALK_WIDTH } from '../../src/sim/roads/profiles';
import { roadGraphIsStronglyConnected } from '../../src/sim/roads/connectivity';
import { ROUTE_PREFERENCES } from '../../src/sim/routing/randomWalk';
import { runTrip } from '../../src/sim/trip/headless';
import { Trip } from '../../src/sim/trip/trip';
import { randomDelays } from './pacing/pacingGrid';

/**
 * Bayside, the ready-made night city: its layout, its water and bridges, its scenery,
 * and (most important) that trips there still park on time.
 */

const city = baysideCity();
const scenery = city.scenery!;
const terrain = scenery.terrain;
const { edges, nodes } = city.graph;
const skyline = edges.filter((e) => e.elevated && e.type === 'arterial');

describe('Bayside layout', () => {
  it('passes every map-editor safety check', () => {
    expect(checkPlan(BAYSIDE_PLAN, BAYSIDE_CONFIG).problems).toEqual([]);
    expect(roadGraphIsStronglyConnected(city.graph)).toBe(true);
  });

  it('is the same city every time', () => {
    const again = generateCityFromPlan(BAYSIDE_PLAN, BAYSIDE_CONFIG);
    expect(again.buildings).toEqual(city.buildings);
    expect(again.scenery?.signs).toEqual(scenery.signs);
    expect(again.scenery?.forest).toEqual(scenery.forest);
  });

  it('has the stadium and Ferris wheel in the north-west, by the sea', () => {
    const stadium = city.landmarks.find((l) => l.kind === 'stadium');
    const wheel = city.landmarks.find((l) => l.kind === 'wheel');
    expect(stadium && wheel).toBeTruthy();
    for (const l of [stadium!, wheel!]) {
      expect(l.center.x).toBeLessThan(0);
      expect(l.center.y).toBeGreaterThan(terrain.beachTopY - 300);
    }
    // The wheel stands in its own little park: trees round it, none on it.
    const nearWheel = city.props.trees.filter(
      (t) => Math.hypot(t.pos.x - wheel!.center.x, t.pos.y - wheel!.center.y) < 60,
    );
    expect(nearWheel.length).toBeGreaterThan(5);
  });

  it('puts downtown in the middle, tallest at its centre', () => {
    const towers = city.buildings.filter((b) => b.district === 'downtown');
    const height = (b: (typeof towers)[number]) => b.height + (b.tower?.height ?? 0);
    // Downtown's middle: the average of its blocks' centres.
    const blocks = city.blocks.filter((b) => b.district === 'downtown').map((b) => b.bounds);
    const cx = blocks.reduce((s, r) => s + (r.minX + r.maxX) / 2, 0) / blocks.length;
    const cy = blocks.reduce((s, r) => s + (r.minY + r.maxY) / 2, 0) / blocks.length;
    const dist = (b: (typeof towers)[number]) =>
      Math.hypot(
        (b.footprint.minX + b.footprint.maxX) / 2 - cx,
        (b.footprint.minY + b.footprint.maxY) / 2 - cy,
      );
    const inner = towers.filter((b) => dist(b) < 100);
    const outer = towers.filter((b) => dist(b) > 250);
    const mean = (list: typeof towers) => list.reduce((s, b) => s + height(b), 0) / list.length;
    expect(mean(inner)).toBeGreaterThan(mean(outer) * 1.4);
    // Nothing ordinary outgrows the landmark tower (180 m).
    for (const b of towers) expect(height(b)).toBeLessThan(180);
    expect(new Set(city.blocks.map((b) => b.district)).size).toBe(4);
  });

  it('has nine ways on and off the highway, none on the sea side', () => {
    expect(city.interchanges).toHaveLength(9);
    expect(city.interchanges.some((i) => i.side === 'north')).toBe(false);
    for (const side of ['south', 'east', 'west'] as const) {
      expect(city.interchanges.filter((i) => i.side === side)).toHaveLength(3);
    }
  });
});

describe('Bayside water and bridges', () => {
  it('has the sea to the north, a beach between, and the river to the south', () => {
    expect(surfaceAt(terrain, { x: 0, y: 0 })).toBe('land');
    expect(surfaceAt(terrain, { x: 0, y: terrain.beachTopY + 5 })).toBe('sand');
    expect(surfaceAt(terrain, { x: 0, y: terrain.coastY + 200 })).toBe('water');
    expect(surfaceAt(terrain, { x: 0, y: (terrain.riverNorthY + terrain.riverSouthY) / 2 })).toBe(
      'water',
    );
    expect(surfaceAt(terrain, { x: 0, y: terrain.riverSouthY - 50 })).toBe('land');
    // The waterline curves gently: further out in the middle of the cove.
    const mid = (terrain.beachMinX + terrain.beachMaxX) / 2;
    expect(waterlineY(terrain, mid)).toBeGreaterThan(waterlineY(terrain, terrain.beachMinX + 5));
  });

  it('builds a bridge under every road that crosses water', () => {
    for (const edge of edges) {
      for (let s = 0; s <= edge.length; s += 5) {
        const p = pointAlong(edge.centerline, s).pos;
        if (surfaceAt(terrain, p) === 'land') continue;
        const covered = scenery.spans.some((span) =>
          span.line.some((q, k) => k > 0 && nearSegment(p, at(span.line, k - 1), q, 1)),
        );
        expect(covered, `edge ${edge.id} at ${s.toFixed(0)} m`).toBe(true);
      }
    }
  });

  it('has the tall Skyline Bridge from the highway straight into downtown', () => {
    expect(skyline).toHaveLength(2);
    for (const e of skyline) expect(e.peak).toBe(14);
    const inbound = skyline.find((e) => at(nodes, e.from).kind === 'rampJunction');
    expect(inbound?.id).toBe(scenery.viewDrive);
    // It heads north, along the boulevard.
    const line = inbound!.centerline;
    expect(at(line, line.length - 1).y).toBeGreaterThan(at(line, 0).y);
    expect(scenery.spans.filter((s) => s.kind === 'skyline')).toHaveLength(1);
  });
});

describe('Bayside scenery', () => {
  const roads = new RoadIndex(city.graph);

  it('keeps every tree off the roads, the sand and the water', () => {
    for (const t of [...scenery.forest, ...scenery.parkTrees]) {
      expect(surfaceAt(terrain, t.pos)).toBe('land');
      expect(roads.clearance(t.pos)).toBeGreaterThan(2);
    }
  });

  it('lines the outside of the highway with forest all the way round', () => {
    const ring = city.highwayRing;
    // Check every 200 m of the ring that's over land: forest within 60 m outward.
    let checked = 0;
    for (let k = 0; k < ring.length; k += 3) {
      const p = at(ring, k);
      if (surfaceAt(terrain, p) !== 'land') continue;
      const near = scenery.forest.some((t) => Math.hypot(t.pos.x - p.x, t.pos.y - p.y) < 60);
      expect(near, `no forest near (${p.x.toFixed(0)}, ${p.y.toFixed(0)})`).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
    expect(scenery.forest.length).toBeGreaterThan(1500);
  });

  it('signs every exit, the landmarks and the street corners', () => {
    const kinds = (k: string) => scenery.signs.filter((s) => s.kind === k);
    // One exit sign per ramp leaving the highway: two per interchange.
    expect(kinds('gantry')).toHaveLength(city.interchanges.length * 2);
    expect(kinds('gantry').some((s) => s.lines[0]?.includes('Skyline Bridge'))).toBe(true);
    expect(kinds('speed').length).toBeGreaterThan(9);
    const guides = kinds('guide').map((s) => s.lines[0] ?? '');
    for (const place of ['Stadium', 'Ferris Wheel', 'Beach & Pier']) {
      expect(
        guides.some((g) => g.includes(place)),
        place,
      ).toBe(true);
    }
    // Street-name poles stand on a corner sidewalk: round a block, outside its lot.
    for (const s of kinds('street')) {
      const onWalk = city.blocks.some(
        (b) => rectContains(grow(b.lot, SIDEWALK_WIDTH), s.pos) && !rectContains(b.lot, s.pos),
      );
      expect(onWalk, `sign at ${s.pos.x.toFixed(0)}, ${s.pos.y.toFixed(0)}`).toBe(true);
    }
    expect(kinds('street').length).toBeGreaterThan(200);
  });

  it('puts neon on shops and downtown, not on houses', () => {
    expect(scenery.neon.length).toBeGreaterThan(300);
    const districtAt = (x: number, y: number) =>
      city.blocks.find((b) => rectContains(b.bounds, { x, y }))?.district;
    for (const n of scenery.neon) expect(districtAt(n.pos.x, n.pos.y)).not.toBe('suburban');
    expect(scenery.neon.some((n) => n.kind === 'roof')).toBe(true);
  });

  it('has benches on the promenade, the pier and the riverside', () => {
    const p = terrain.promenade;
    expect(scenery.benches.some((b) => rectContains(p, b.pos))).toBe(true);
    expect(scenery.benches.some((b) => b.pos.y > terrain.pier.from.y + 5)).toBe(true);
    expect(scenery.benches.some((b) => Math.abs(b.pos.y - terrain.riverNorthY) < 10)).toBe(true);
    expect(scenery.palms.length).toBeGreaterThan(40);
  });
});

describe('Bayside trips', () => {
  it('parks every trip within ±2 s, with every route preference', () => {
    const late: string[] = [];
    for (const minutes of [5, 25, 60]) {
      for (let seed = 0; seed < 10; seed++) {
        for (const preference of ROUTE_PREFERENCES) {
          const duration = minutes * 60;
          const r = runTrip({
            city,
            duration,
            preference,
            seed,
            delays: randomDelays(seed, duration),
          });
          if (!(Math.abs(r.error) <= 2)) late.push(`${minutes} min seed ${seed} ${preference}`);
          expect(r.stats.maxOverspeed).toBeLessThanOrEqual(1e-9);
        }
      }
    }
    expect(late).toEqual([]);
  });

  it('parks on time in heavy traffic too', () => {
    for (let seed = 0; seed < 6; seed++) {
      const r = runTrip({
        city,
        duration: 600,
        preference: 'normal',
        seed: 2000 + seed,
        traffic: 'heavy',
      });
      expect(Math.abs(r.error)).toBeLessThanOrEqual(2);
      expect(r.stats.lastMinuteHolds).toBe(0);
    }
  });

  it('drives in over the Skyline Bridge on trips of 10 minutes or more', () => {
    for (const preference of ['normal', 'preferHighways'] as const) {
      for (let seed = 0; seed < 8; seed++) {
        const trip = new Trip({ city, duration: 600, preference, seed: 300 + seed });
        for (let t = 0; t <= 600 && trip.phase !== 'parked'; t += 1) trip.advanceTo(t);
        const crossed = trip.route.segments.some(
          (s) => s.kind === 'edge' && s.ref === scenery.viewDrive,
        );
        expect(crossed, `${preference} seed ${seed}`).toBe(true);
      }
    }
  });

  it('never takes the bridge when avoiding highways (it only leads to the highway)', () => {
    for (let seed = 0; seed < 6; seed++) {
      const trip = new Trip({ city, duration: 900, preference: 'avoidHighways', seed });
      for (let t = 0; t <= 900 && trip.phase !== 'parked'; t += 1) trip.advanceTo(t);
      expect(trip.route.segments.some((s) => s.elevated)).toBe(false);
    }
  });
});

function grow(r: Rect, by: number): Rect {
  return { minX: r.minX - by, maxX: r.maxX + by, minY: r.minY - by, maxY: r.maxY + by };
}

function nearSegment(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
  tolerance: number,
): boolean {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const t =
    len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2));
  return Math.hypot(p.x - a.x - abx * t, p.y - a.y - aby * t) <= tolerance;
}
