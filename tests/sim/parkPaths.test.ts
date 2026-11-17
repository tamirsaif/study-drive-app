import { describe, expect, it } from 'vitest';
import type { City } from '../../src/sim/city/generateCity';
import { onLandmark } from '../../src/sim/city/landmarks';
import { distanceToPaths, type Park } from '../../src/sim/city/parkPaths';
import { baysideCity } from '../../src/sim/city/presets/bayside';
import { angleDiff, at, rectCenter, type Vec2 } from '../../src/sim/geometry';
import { PedestrianWorld } from '../../src/sim/pedestrians/walkers';
import { createRng } from '../../src/sim/rng';
import { STEP } from '../../src/sim/trip/trip';
import { cityFor } from './cities';

const cities: Array<[string, City]> = [
  ['random 1', cityFor(1)],
  ['random 5', cityFor(5)],
  ['random maple-42', cityFor('maple-42')],
  ['Bayside', baysideCity()],
];

const isParkLike = (city: City, blockId: number): boolean => {
  const block = city.blocks.find((b) => b.id === blockId);
  if (block?.use === 'park') return true;
  return city.landmarks.some(
    (l) => l.blockId === blockId && (l.kind === 'pond' || l.kind === 'wheel' || l.kind === 'plaza'),
  );
};

/** Every node reachable from the first one. */
function connected(park: Park): boolean {
  const seen = new Set<number>([0]);
  const todo = [0];
  while (todo.length > 0) {
    const n = todo.pop() as number;
    for (const e of at(park.nodes, n).edges) {
      const edge = at(park.edges, e);
      for (const m of [edge.a, edge.b]) {
        if (!seen.has(m)) {
          seen.add(m);
          todo.push(m);
        }
      }
    }
  }
  return seen.size === park.nodes.length;
}

describe('park paths', () => {
  it.each(cities)('%s: every park, pond, wheel and plaza has joined-up paths', (_, city) => {
    const parkBlocks = city.blocks.filter((b) => isParkLike(city, b.id));
    expect(parkBlocks.length).toBeGreaterThan(0);
    for (const block of parkBlocks) {
      const park = city.parks.find((p) => p.blockId === block.id);
      expect(park, `block ${block.id}`).toBeDefined();
      if (!park) continue;
      expect(park.nodes.filter((n) => n.entrance).length).toBeGreaterThanOrEqual(2);
      expect(connected(park)).toBe(true);
      expect(park.lamps.length).toBeGreaterThan(0);
    }
  });

  it.each(cities)(
    '%s: paths stay on their lot and off the water, fountain and wheel',
    (_, city) => {
      for (const park of city.parks) {
        const lot = park.lot;
        const landmark = city.landmarks.find((l) => l.blockId === park.blockId);
        for (const edge of park.edges) {
          for (const p of edge.points) {
            expect(p.x).toBeGreaterThanOrEqual(lot.minX - 1e-6);
            expect(p.x).toBeLessThanOrEqual(lot.maxX + 1e-6);
            expect(p.y).toBeGreaterThanOrEqual(lot.minY - 1e-6);
            expect(p.y).toBeLessThanOrEqual(lot.maxY + 1e-6);
            if (landmark) expect(onLandmark(landmark, p, park.width / 2 - 0.2)).toBe(false);
          }
        }
        // Ways in sit on the lot's edge, where the sidewalk is.
        for (const n of park.nodes) {
          if (!n.entrance) continue;
          const edgeGap = Math.min(
            Math.abs(n.pos.x - lot.minX),
            Math.abs(n.pos.x - lot.maxX),
            Math.abs(n.pos.y - lot.minY),
            Math.abs(n.pos.y - lot.maxY),
          );
          expect(edgeGap).toBeLessThan(1e-6);
        }
      }
    },
  );

  it.each(cities)('%s: trees and stands keep off the paths', (_, city) => {
    for (const park of city.parks) {
      const inLot = (p: Vec2): boolean =>
        p.x > park.lot.minX && p.x < park.lot.maxX && p.y > park.lot.minY && p.y < park.lot.maxY;
      for (const t of city.props.trees) {
        if (inLot(t.pos)) expect(distanceToPaths(park, t.pos)).toBeGreaterThan(park.width / 2 + 1);
      }
      for (const s of city.stands) {
        if (s.blockId !== park.blockId) continue;
        expect(distanceToPaths(park, rectCenter(s.footprint))).toBeGreaterThan(park.width / 2);
      }
    }
  });
});

/** Runs people round `at` and returns how many were in the park, and any odd moves. */
function watchPark(city: City, park: Park, steps: number): { inPark: number; errors: string[] } {
  const people = new PedestrianWorld(city, 1, createRng(`park-${park.blockId}`));
  const gate = { crossingClear: () => true };
  const focus = rectCenter(park.lot);
  const errors: string[] = [];
  const was = new Map<number, Vec2>();
  let inPark = 0;
  for (let i = 0; i < steps; i++) {
    people.step(STEP, focus, 0, gate);
    for (const w of people.walkers) {
      const before = was.get(w.id);
      if (!w.active) {
        was.delete(w.id);
        continue;
      }
      was.set(w.id, w.pos);
      if (!before || before !== w.prevPos) continue;
      const dx = w.pos.x - w.prevPos.x;
      const dy = w.pos.y - w.prevPos.y;
      const moved = Math.hypot(dx, dy);
      if (moved > 1.7 * STEP + 1e-3) errors.push(`walker ${w.id} jumped ${moved.toFixed(2)} m`);
      if (Math.abs(angleDiff(w.prevHeading, w.heading)) > 3.3 * STEP)
        errors.push(`walker ${w.id} spun`);
      // Only people in (or turning into or out of) the park are watched here.
      if (w.park < 0) continue;
      if (moved < 0.1 * STEP) continue;
      const mid = w.prevHeading + angleDiff(w.prevHeading, w.heading) / 2;
      const off = Math.abs(angleDiff(Math.atan2(dy, dx), mid));
      if (off > (w.speed > 0.3 ? 1 : 1.6))
        errors.push(`walker ${w.id} (${w.legKind}) walking ${off.toFixed(2)} rad off`);
    }
    if (i === steps - 1) {
      inPark = people.walkers.filter((w) => w.active && w.park >= 0 && w.legKind !== 'exit').length;
    }
  }
  return { inPark, errors };
}

describe('people in the parks', () => {
  const bayside = baysideCity();

  it('crowd round the fountain plazas', () => {
    const plazas = bayside.parks.filter((p) => p.kind === 'plaza');
    expect(plazas.length).toBeGreaterThan(0);
    for (const plaza of plazas) {
      const { inPark, errors } = watchPark(bayside, plaza, 1500);
      expect(inPark).toBeGreaterThanOrEqual(15);
      expect(errors.slice(0, 5)).toEqual([]);
    }
  });

  it('stroll the parks, the pond and round the Ferris wheel, walking naturally', () => {
    for (const kind of ['park', 'pond', 'wheel'] as const) {
      const park = bayside.parks.find((p) => p.kind === kind);
      expect(park, kind).toBeDefined();
      if (!park) continue;
      const { inPark, errors } = watchPark(bayside, park, 1500);
      expect(inPark, kind).toBeGreaterThanOrEqual(4);
      expect(errors.slice(0, 5)).toEqual([]);
    }
  });

  it('come and go: people walk in from the sidewalk and back out', () => {
    const park = at(
      bayside.parks.filter((p) => p.kind === 'park'),
      0,
    );
    const people = new PedestrianWorld(bayside, 1, createRng('come-and-go'));
    const gate = { crossingClear: () => true };
    let entered = 0;
    let left = 0;
    const kinds = new Map<number, string>();
    for (let i = 0; i < 4000; i++) {
      people.step(STEP, rectCenter(park.lot), 0, gate);
      for (const w of people.walkers) {
        const before = kinds.get(w.id);
        if (w.active && w.legKind !== before) {
          if (w.legKind === 'enter') entered++;
          if (w.legKind === 'exit') left++;
        }
        kinds.set(w.id, w.active ? w.legKind : 'none');
      }
    }
    expect(entered).toBeGreaterThan(10);
    expect(left).toBeGreaterThan(10);
  });
});
