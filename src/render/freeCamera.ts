import * as THREE from 'three';
import type { Vec2 } from '../sim/geometry';
import { toWorld } from './coords';

/**
 * The explorer's camera: fly anywhere over the city.
 *
 * - W A S D or the arrow keys move; Q / E (or Page Down / Page Up) go down / up.
 * - Hold Shift to go faster, Alt to go slower.
 * - Drag with the mouse to look round; the scroll wheel moves forward and back.
 *
 * Speed grows with height, so crossing the city from high up is quick and walking
 * pace at street level stays gentle. Every move eases in and out: no jerks.
 */

/** Speed per meter of height above the ground (m/s), within these limits. */
const SPEED_PER_HEIGHT = 0.9;
const MIN_SPEED = 4;
const MAX_SPEED = 260;
/** Eye height limits (m). */
const MIN_HEIGHT = 1.2;
const MAX_HEIGHT = 1200;
/** How quickly movement catches up with the keys (1/s). */
const EASE = 8;
/** Mouse look: radians per pixel dragged. */
const LOOK_SPEED = 0.0035;
const MAX_PITCH = 1.5;
/** A fly-to takes this long (s). */
const FLY_TIME = 1.6;

export class FreeCamera {
  /** Eye position: map x, y and height (m). */
  readonly eye = { x: 0, y: 0, h: 40 };
  /** Heading (radians, 0 = east, anticlockwise) and pitch (radians, negative = down). */
  heading = 0;
  pitch = -0.35;

  private readonly keys = new Set<string>();
  private readonly velocity = new THREE.Vector3();
  private dragging: { x: number; y: number } | null = null;
  private wheel = 0;
  private flight: {
    from: THREE.Vector3;
    to: THREE.Vector3;
    look: { from: [number, number]; to: [number, number] } | null;
    t: number;
  } | null = null;
  private readonly dom: HTMLElement;

  /** True while a fly-to is under way. */
  get flying(): boolean {
    return this.flight !== null;
  }

  constructor(dom: HTMLElement) {
    this.dom = dom;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    dom.addEventListener('pointerdown', this.onDown);
    dom.addEventListener('pointermove', this.onMove);
    dom.addEventListener('pointerup', this.onUp);
    dom.addEventListener('pointercancel', this.onUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
  }

  /**
   * Glides to a point on the map, `height` m up, turning to `look` on the way (or
   * keeping the current view direction).
   */
  flyTo(target: Vec2, height: number, look: { heading: number; pitch: number } | null): void {
    // Turn the short way round.
    const heading = look
      ? this.heading +
        Math.atan2(Math.sin(look.heading - this.heading), Math.cos(look.heading - this.heading))
      : this.heading;
    this.flight = {
      from: new THREE.Vector3(this.eye.x, this.eye.y, this.eye.h),
      to: new THREE.Vector3(target.x, target.y, clamp(height, MIN_HEIGHT, MAX_HEIGHT)),
      look: look ? { from: [this.heading, this.pitch], to: [heading, look.pitch] } : null,
      t: 0,
    };
    this.velocity.set(0, 0, 0);
  }

  /** Puts the camera somewhere straight away. */
  jumpTo(target: Vec2, height: number, heading: number, pitch: number): void {
    this.eye.x = target.x;
    this.eye.y = target.y;
    this.eye.h = clamp(height, MIN_HEIGHT, MAX_HEIGHT);
    this.heading = heading;
    this.pitch = pitch;
    this.flight = null;
    this.velocity.set(0, 0, 0);
  }

  /** Moves for `dt` seconds of real time and places `camera`. */
  update(dt: number, camera: THREE.PerspectiveCamera): void {
    if (this.flight) {
      const f = this.flight;
      f.t = Math.min(1, f.t + dt / FLY_TIME);
      const k = f.t * f.t * (3 - 2 * f.t);
      // Arc up a little on the way, so long hops pass over the rooftops.
      const lift = Math.sin(Math.PI * k) * Math.min(150, f.from.distanceTo(f.to) * 0.2);
      this.eye.x = f.from.x + (f.to.x - f.from.x) * k;
      this.eye.y = f.from.y + (f.to.y - f.from.y) * k;
      this.eye.h = f.from.z + (f.to.z - f.from.z) * k + lift;
      if (f.look) {
        this.heading = f.look.from[0] + (f.look.to[0] - f.look.from[0]) * k;
        this.pitch = f.look.from[1] + (f.look.to[1] - f.look.from[1]) * k;
      }
      if (f.t >= 1) this.flight = null;
    } else {
      this.move(dt);
    }
    camera.position.set(...toWorld({ x: this.eye.x, y: this.eye.y }, this.eye.h));
    camera.quaternion.setFromEuler(
      new THREE.Euler(this.pitch, this.heading - Math.PI / 2, 0, 'YXZ'),
    );
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.dom.removeEventListener('pointerdown', this.onDown);
    this.dom.removeEventListener('pointermove', this.onMove);
    this.dom.removeEventListener('pointerup', this.onUp);
    this.dom.removeEventListener('pointercancel', this.onUp);
    this.dom.removeEventListener('wheel', this.onWheel);
  }

  private move(dt: number): void {
    const k = this.keys;
    const forward = axis(k, ['w', 'arrowup'], ['s', 'arrowdown']) + this.wheel;
    // A turn of the wheel is a push that fades out.
    this.wheel *= Math.exp(-6 * dt);
    const right = axis(k, ['d', 'arrowright'], ['a', 'arrowleft']);
    const up = axis(k, ['e', 'pageup'], ['q', 'pagedown']);
    let speed = clamp(this.eye.h * SPEED_PER_HEIGHT, MIN_SPEED, MAX_SPEED);
    if (k.has('shift')) speed *= 3;
    if (k.has('alt')) speed *= 0.3;
    // Forward follows the heading on the ground; up and down are straight up and down.
    const fx = Math.cos(this.heading);
    const fy = Math.sin(this.heading);
    const wanted = new THREE.Vector3(
      (fx * forward + fy * right) * speed,
      (fy * forward - fx * right) * speed,
      up * speed * 0.6,
    );
    this.velocity.lerp(wanted, 1 - Math.exp(-EASE * dt));
    this.eye.x += this.velocity.x * dt;
    this.eye.y += this.velocity.y * dt;
    this.eye.h = clamp(this.eye.h + this.velocity.z * dt, MIN_HEIGHT, MAX_HEIGHT);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    // Typing in the overlay's fields isn't flying.
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    this.keys.add(e.key.toLowerCase());
    if (e.key.startsWith('Arrow') || e.key === ' ') e.preventDefault();
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.key.toLowerCase());
  };

  private readonly onBlur = (): void => this.keys.clear();

  private readonly onDown = (e: PointerEvent): void => {
    this.dragging = { x: e.clientX, y: e.clientY };
    this.dom.setPointerCapture(e.pointerId);
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    this.heading -= (e.clientX - this.dragging.x) * LOOK_SPEED;
    this.pitch = clamp(
      this.pitch - (e.clientY - this.dragging.y) * LOOK_SPEED,
      -MAX_PITCH,
      MAX_PITCH,
    );
    this.dragging = { x: e.clientX, y: e.clientY };
  };

  private readonly onUp = (): void => {
    this.dragging = null;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.wheel = clamp(this.wheel - e.deltaY / 60, -4, 4);
  };
}

function axis(keys: Set<string>, plus: string[], minus: string[]): number {
  const p = plus.some((k) => keys.has(k)) ? 1 : 0;
  const m = minus.some((k) => keys.has(k)) ? 1 : 0;
  return p - m;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
