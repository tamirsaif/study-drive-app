import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { toWorld, yawFromHeading } from '../../src/render/coords';

describe('map to 3D coordinates', () => {
  it('puts north "into the screen" (−z) and east to the right (+x)', () => {
    expect(toWorld({ x: 10, y: 0 })).toEqual([10, 0, -0]);
    expect(toWorld({ x: 0, y: 10 }, 2)).toEqual([0, 2, -10]);
  });

  it('turns an object so its front faces along the heading', () => {
    // Three.js objects face −z. After the yaw, that forward vector must match the
    // heading converted to world coordinates. A sign error here would mirror the city.
    for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.7]) {
      const forward = new THREE.Vector3(0, 0, -1).applyAxisAngle(
        new THREE.Vector3(0, 1, 0),
        yawFromHeading(heading),
      );
      const [x, , z] = toWorld({ x: Math.cos(heading), y: Math.sin(heading) });
      expect(forward.x).toBeCloseTo(x, 9);
      expect(forward.z).toBeCloseTo(z, 9);
    }
  });
});
