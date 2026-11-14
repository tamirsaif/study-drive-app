import * as THREE from 'three';
import type { Rng } from '../sim/rng';

/**
 * Falling rain around the camera: a few thousand short streaks in a box that
 * follows the camera. All the motion happens on the graphics card (vertex shader),
 * so the main thread only updates three numbers per frame, and it's one draw call.
 *
 * Each drop has a fixed spot in the world, wrapped into the box around the camera,
 * so as the car drives forward the drops rush past instead of riding along with it.
 */

const DROPS = 4000;
/** Size of the box of rain around the camera (m). Beyond it, rain is too faint to see. */
const BOX = new THREE.Vector3(44, 22, 44);
const FALL_SPEED = 9;
/** Streak length, as the distance a drop covers in this time (s): motion blur. */
const STREAK_TIME = 0.028;
/** No drops within this horizontal distance of the camera: that's inside the car. */
const CABIN_RADIUS = 1.7;

export class Rain {
  readonly mesh: THREE.LineSegments;
  private readonly uniforms = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
    uVelocity: { value: new THREE.Vector3() },
    uColor: { value: new THREE.Color('#c4ccd6') },
    uOpacity: { value: 0 },
  };

  constructor(rng: Rng) {
    // Two vertices per drop share the same random spot; `aEnd` marks the tail.
    const spots = new Float32Array(DROPS * 2 * 3);
    const ends = new Float32Array(DROPS * 2);
    for (let i = 0; i < DROPS; i++) {
      const x = rng.float() * BOX.x;
      const y = rng.float() * BOX.y;
      const z = rng.float() * BOX.z;
      spots.set([x, y, z, x, y, z], i * 6);
      ends[i * 2 + 1] = 1;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(spots, 3));
    geometry.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, uBox: { value: BOX } },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uCenter;
        uniform vec3 uVelocity;
        uniform vec3 uBox;
        attribute float aEnd;
        varying float vFade;
        void main() {
          // Fall, then wrap the fixed world spot into the box around the camera.
          vec3 p = position;
          p.y -= uTime * ${FALL_SPEED.toFixed(1)};
          vec3 world = uCenter + mod(p - uCenter, uBox) - uBox * 0.5;
          // The tail trails behind along the drop's motion as seen from the car.
          vec3 relative = vec3(0.0, -${FALL_SPEED.toFixed(1)}, 0.0) - uVelocity;
          world -= relative * ${STREAK_TIME} * aEnd;
          vec3 offset = world - uCenter;
          float flat2 = length(offset.xz);
          // Fade out toward the edge of the box, and hide drops inside the cabin.
          vFade = (1.0 - smoothstep(0.55, 1.0, length(offset / (uBox * 0.5))))
            * step(${CABIN_RADIUS.toFixed(1)}, flat2);
          gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vFade;
        void main() {
          if (vFade <= 0.0) discard;
          gl_FragColor = vec4(uColor, uOpacity * vFade);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.LineSegments(geometry, material);
    // The box moves with the camera, so it is always in view.
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /**
   * @param amount 0 (none) to 1 (full rain)
   * @param brightness how lit the streaks look (dimmer at night)
   */
  setAmount(amount: number, brightness: number): void {
    this.mesh.visible = amount > 0;
    this.uniforms.uOpacity.value = 0.45 * amount;
    this.uniforms.uColor.value.set('#c4ccd6').multiplyScalar(brightness);
  }

  /**
   * @param time seconds on any steady clock
   * @param camera where the rain box is centred
   * @param velocity the car's velocity (m/s), for the slant of the streaks
   */
  update(time: number, camera: THREE.Vector3, velocity: THREE.Vector3): void {
    if (!this.mesh.visible) return;
    // Wrap the time so the shader's float maths stays precise on long trips. The
    // period is a whole number of falls through the box, so the wrap is invisible.
    this.uniforms.uTime.value = time % ((BOX.y / FALL_SPEED) * 100);
    this.uniforms.uCenter.value.copy(camera);
    this.uniforms.uVelocity.value.copy(velocity);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
