import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildCarBody, buildFarCar, buildWheel } from '../../src/render/cars/carBody';
import { wantsFarShape } from '../../src/render/cars/fleet';
import { CAR_SHAPES, PLAYER_SHAPE } from '../../src/render/cars/shapes';
import { CAR_MODELS } from '../../src/sim/vehicles/catalog';

const triangles = (g: THREE.BufferGeometry): number => (g.index?.count ?? 0) / 3;

describe('car shapes', () => {
  it.each(CAR_MODELS)('$kind matches its catalog size', (model) => {
    const { geometry } = buildCarBody({ shape: CAR_SHAPES[model.kind], width: model.width });
    const box = geometry.boundingBox as THREE.Box3;
    // Lamps and plates stand a few centimetres off the ends.
    expect(box.max.z - box.min.z).toBeGreaterThan(model.length - 0.01);
    expect(box.max.z - box.min.z).toBeLessThan(model.length + 0.08);
    // The roof (a taxi's sign and roof rails sit a little above it).
    expect(box.max.y).toBeGreaterThan(model.height - 0.02);
    expect(box.max.y).toBeLessThan(model.height + 0.13);
    // Wheels touch the road; nothing goes below it.
    expect(box.min.y).toBeCloseTo(0, 2);
    // Mirrors stick out beyond the body sides.
    expect(box.max.x).toBeGreaterThan(model.width / 2);
    expect(box.max.x).toBeLessThan(model.width / 2 + 0.25);
    expect(box.min.x).toBeCloseTo(-box.max.x, 5);
  });

  it.each(CAR_MODELS)('$kind stays cheap to draw, near and far', (model) => {
    const options = { shape: CAR_SHAPES[model.kind], width: model.width };
    const near = buildCarBody(options).geometry;
    const far = buildFarCar(options).geometry;
    expect(triangles(near)).toBeLessThan(800);
    expect(triangles(far)).toBeLessThan(40);
    for (const g of [near, far]) {
      const position = g.getAttribute('position');
      for (let i = 0; i < position.count * 3; i++) {
        expect(Number.isFinite(position.array[i])).toBe(true);
      }
      // Both shapes carry the same data, so they can share one batch.
      expect(Object.keys(g.attributes).sort()).toEqual(['carMask', 'color', 'normal', 'position']);
    }
  });

  it('every station list runs nose to tail, and its lamps sit on the ends', () => {
    for (const shape of [...Object.values(CAR_SHAPES), PLAYER_SHAPE]) {
      const zs = shape.stations.map((s) => s.z);
      expect([...zs].sort((a, b) => a - b)).toEqual(zs);
      const { head, tail } = buildCarBody({ shape, width: 1.85 });
      expect(head.z).toBeLessThan(zs[0] as number);
      expect(tail.z).toBeGreaterThan(zs[zs.length - 1] as number);
    }
  });

  it('switches to the far shape with a margin, so cars at the limit do not flicker', () => {
    expect(wantsFarShape(50 * 50, false)).toBe(false);
    expect(wantsFarShape(300 * 300, false)).toBe(true);
    // Between the two limits a car keeps whichever shape it already has.
    expect(wantsFarShape(122 * 122, false)).toBe(false);
    expect(wantsFarShape(122 * 122, true)).toBe(true);
  });

  it.each(CAR_MODELS)('$kind has see-through glass and a soft shadow, kept apart', (model) => {
    const options = { shape: CAR_SHAPES[model.kind], width: model.width };
    const { overlay, wheels } = buildCarBody(options);
    // Overlay colours carry an alpha: glass part see-through, shadow fading to nothing.
    const color = overlay.getAttribute('color');
    expect(color.itemSize).toBe(4);
    const alphas = Array.from({ length: color.count }, (_, i) => color.getW(i));
    expect(Math.min(...alphas)).toBe(0);
    expect(alphas.some((a) => a > 0.4 && a < 0.8)).toBe(true);
    // The shadow spreads past the body, so it has no hard edge at the car's outline.
    const box = new THREE.Box3().setFromBufferAttribute(
      overlay.getAttribute('position') as THREE.BufferAttribute,
    );
    expect(box.max.x).toBeGreaterThan(model.width / 2 + 0.3);
    // Without wheels the body is lighter; the wheels sit where the body's were.
    const bare = buildCarBody({ ...options, wheels: false }).geometry;
    expect(triangles(bare)).toBeLessThan(triangles(buildCarBody(options).geometry) - 100);
    expect(wheels.radius).toBe(CAR_SHAPES[model.kind].wheelRadius);
  });

  it('builds a round wheel centred on its axle', () => {
    const g = buildWheel(0.35, 12);
    const box =
      g.boundingBox ??
      new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute);
    expect(box.max.y).toBeCloseTo(0.35, 2);
    expect(box.min.y).toBeCloseTo(-0.35, 2);
  });
});
