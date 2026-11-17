import { describe, expect, it } from 'vitest';
import { distanceToLine } from '../../src/sim/city/billboards';
import { generateCity, type City } from '../../src/sim/city/generateCity';
import { baysideCity } from '../../src/sim/city/presets/bayside';
import { surfaceAt } from '../../src/sim/city/scenery/terrain';
import { distance, rectContains } from '../../src/sim/geometry';
import { halfWidth } from '../../src/sim/roads/profiles';
import { cityFor } from './cities';

const cities: Array<[string, City]> = [
  ['random 1', cityFor(1)],
  ['random maple-42', cityFor('maple-42')],
  ['Bayside', baysideCity()],
];

describe('billboards', () => {
  it.each(cities)('%s has rooftop and highway billboards, spread out', (_, city) => {
    const roof = city.billboards.filter((b) => b.mount === 'roof');
    const post = city.billboards.filter((b) => b.mount === 'post');
    expect(roof.length).toBeGreaterThanOrEqual(4);
    expect(post.length).toBeGreaterThanOrEqual(4);
    city.billboards.forEach((a, i) => {
      for (const b of city.billboards.slice(i + 1)) {
        expect(distance(a.pos, b.pos)).toBeGreaterThan(140);
      }
    });
  });

  it.each(cities)('%s keeps highway billboards off the roads and the water', (_, city) => {
    for (const b of city.billboards.filter((x) => x.mount === 'post')) {
      for (const e of city.graph.edges) {
        expect(distanceToLine(b.pos, e.centerline)).toBeGreaterThan(halfWidth(e.type) + 5);
      }
      if (city.scenery) expect(surfaceAt(city.scenery.terrain, b.pos)).toBe('land');
    }
  });

  it.each(cities)('%s puts rooftop billboards on a roof, facing a street', (_, city) => {
    for (const b of city.billboards.filter((x) => x.mount === 'roof')) {
      const building = city.buildings.find((x) => rectContains(x.footprint, b.pos));
      expect(building).toBeDefined();
      expect(b.ground).toBe(building?.height);
      expect(b.base).toBeGreaterThan(b.ground);
      // A few meters in front of the board there is no roof: the street side.
      const ahead = { x: b.pos.x + Math.cos(b.heading) * 4, y: b.pos.y + Math.sin(b.heading) * 4 };
      expect(building && rectContains(building.footprint, ahead)).toBe(false);
    }
  });

  it('places the same billboards from the same seed', () => {
    expect(generateCity('study').billboards).toEqual(cityFor('study').billboards);
  });
});
