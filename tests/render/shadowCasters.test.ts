import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  reachesShadowArea,
  SHADOW_ONLY_LAYER,
  ShadowCasters,
} from '../../src/render/shadowCasters';

const car = new THREE.Vector3(100, 0, 50);
const overhead = new THREE.Vector3(0, 1, 0);
// A low sun in the east (+x), like sunset or sunrise.
const low = new THREE.Vector3(Math.cos(0.12), Math.sin(0.12), 0);

describe('shadow casters', () => {
  it('keeps what is near the car and drops what is far to the side', () => {
    expect(reachesShadowArea(new THREE.Vector3(150, 5, 50), 5, car, overhead, 90)).toBe(true);
    expect(reachesShadowArea(new THREE.Vector3(600, 5, 50), 5, car, overhead, 90)).toBe(false);
    // A big building just outside still reaches in.
    expect(reachesShadowArea(new THREE.Vector3(250, 5, 50), 40, car, overhead, 90)).toBe(true);
  });

  it('keeps a far tower that stands between the car and a low sun', () => {
    // 400 m toward the sun: far away, but its long shadow falls on the car.
    expect(reachesShadowArea(new THREE.Vector3(500, 30, 50), 30, car, low, 90)).toBe(true);
    // The same distance sideways from the sunlight never reaches.
    expect(reachesShadowArea(new THREE.Vector3(100, 30, 450), 30, car, low, 90)).toBe(false);
  });

  it('takes over instanced meshes and casts only the nearby copies', () => {
    const root = new THREE.Group();
    const boxes = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial(),
      3,
    );
    [0, 100, 1000].forEach((x, i) =>
      boxes.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, 0)),
    );
    boxes.castShadow = true;
    const quiet = new THREE.InstancedMesh(boxes.geometry.clone(), boxes.material, 1);
    root.add(boxes, quiet);

    const casters = new ShadowCasters([root], 90);
    // The original no longer casts; a mesh that never did is left alone.
    expect(boxes.castShadow).toBe(false);
    expect(casters.group.children).toHaveLength(1);
    const standIn = casters.group.children[0] as THREE.InstancedMesh;
    expect(standIn.castShadow).toBe(true);
    // Only the sun's layer: invisible to the normal camera.
    expect(standIn.layers.test(new THREE.Camera().layers)).toBe(false);
    expect(standIn.layers.isEnabled(SHADOW_ONLY_LAYER)).toBe(true);

    casters.update(new THREE.Vector3(0, 0, 0), overhead);
    expect(standIn.count).toBe(2);
    // A small move changes nothing; a long drive refreshes the list.
    casters.update(new THREE.Vector3(5, 0, 0), overhead);
    expect(standIn.count).toBe(2);
    casters.update(new THREE.Vector3(1000, 0, 0), overhead);
    expect(standIn.count).toBe(1);
    const m = new THREE.Matrix4();
    standIn.getMatrixAt(0, m);
    expect(m.elements[12]).toBe(1000);
  });
});
