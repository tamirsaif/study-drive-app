import * as THREE from 'three';
import { angleDiff, headingOf, sub } from '../sim/geometry';
import type { VehiclePose } from '../sim/vehicle/pose';
import { DRIVER_HEAD } from './carInterior';

/**
 * The driver's eyes. Fixed in the seat, with small, slow movements that make the ride
 * feel real without ever being jarring:
 * - the head leans a little forward when braking and back when speeding up,
 * - it sways sideways in turns and glances slightly into them,
 * - dragging the mouse looks around (limited), and it drifts back when you let go.
 * Press C to switch to a chase camera behind the car (for checking the driving).
 *
 * All smoothing is exponential with time constants, so it behaves the same at any
 * frame rate.
 */

const SWAY_TIME = 0.6;
const GLANCE_TIME = 0.8;
const LOOK_RETURN_TIME = 0.9;
const MAX_GLANCE = 0.3;
const MAX_LOOK_YAW = 1.2;
const MAX_LOOK_PITCH = 0.4;
/** The driver looks slightly down the road, which also brings the dashboard into view. */
const SEAT_PITCH = -0.09;
const CHASE_OFFSET = new THREE.Vector3(0, 3.2, 9);

export type CameraMode = 'driver' | 'chase';

/** Moves `value` toward `target`, covering most of the gap in about `tau` seconds. */
const ease = (value: number, target: number, dt: number, tau: number): number =>
  value + (target - value) * (1 - Math.exp(-dt / tau));

const clampAbs = (v: number, max: number): number => Math.max(-max, Math.min(max, v));

export class DriverCamera {
  readonly camera = new THREE.PerspectiveCamera(65, 1, 0.05, 1500);
  mode: CameraMode = 'driver';

  private swayX = 0;
  private swayZ = 0;
  private pitch = 0;
  private roll = 0;
  private glance = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private dragging: { x: number; y: number } | null = null;
  private readonly dom: HTMLElement;

  constructor(dom: HTMLElement) {
    this.dom = dom;
    dom.addEventListener('pointerdown', this.onDown);
    dom.addEventListener('pointermove', this.onMove);
    dom.addEventListener('pointerup', this.onUp);
    dom.addEventListener('pointercancel', this.onUp);
  }

  toggleMode(): CameraMode {
    this.mode = this.mode === 'driver' ? 'chase' : 'driver';
    return this.mode;
  }

  /**
   * @param dt real seconds since the last frame (for smoothing)
   * @param accel the car's forward acceleration (m/s²)
   */
  update(dt: number, car: THREE.Object3D, pose: VehiclePose, accel: number): void {
    car.updateMatrixWorld();
    if (this.mode === 'chase') {
      this.updateChase(car);
      return;
    }

    // Sideways acceleration in a turn is v²/r = v² × curvature. A left turn pushes the
    // head right (+x); braking pushes it forward (−z) and dips the view.
    const lateral = pose.speed * pose.speed * pose.curvature;
    this.swayX = ease(this.swayX, clampAbs(lateral * 0.012, 0.06), dt, SWAY_TIME);
    this.roll = ease(this.roll, clampAbs(-lateral * 0.008, 0.04), dt, SWAY_TIME);
    this.swayZ = ease(this.swayZ, clampAbs(-accel * 0.03, 0.05), dt, SWAY_TIME);
    this.pitch = ease(this.pitch, clampAbs(accel * 0.01, 0.03), dt, SWAY_TIME);

    // Glance a little toward where the road goes.
    // At the very end of the route the look-ahead point sits on the car itself, so
    // there's no direction to glance in.
    const ahead = sub(pose.lookAhead, pose.pos);
    const turnAhead =
      Math.hypot(ahead.x, ahead.y) > 1 ? angleDiff(pose.heading, headingOf(ahead)) : 0;
    this.glance = ease(this.glance, clampAbs(turnAhead * 0.5, MAX_GLANCE), dt, GLANCE_TIME);

    if (!this.dragging) {
      this.lookYaw = ease(this.lookYaw, 0, dt, LOOK_RETURN_TIME);
      this.lookPitch = ease(this.lookPitch, 0, dt, LOOK_RETURN_TIME);
    }

    const head = DRIVER_HEAD.clone().add(new THREE.Vector3(this.swayX, 0, this.swayZ));
    this.camera.position.copy(car.localToWorld(head));
    const local = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        SEAT_PITCH + this.pitch + this.lookPitch,
        this.glance + this.lookYaw,
        this.roll,
        'YXZ',
      ),
    );
    this.camera.quaternion.copy(car.getWorldQuaternion(new THREE.Quaternion()).multiply(local));
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.dom.removeEventListener('pointerdown', this.onDown);
    this.dom.removeEventListener('pointermove', this.onMove);
    this.dom.removeEventListener('pointerup', this.onUp);
    this.dom.removeEventListener('pointercancel', this.onUp);
  }

  /**
   * Fixed behind and above the car. No smoothing: the car's motion is already smooth,
   * and smoothing would leave the camera trailing behind in sped-up checks.
   */
  private updateChase(car: THREE.Object3D): void {
    this.camera.position.copy(car.localToWorld(CHASE_OFFSET.clone()));
    this.camera.lookAt(car.localToWorld(new THREE.Vector3(0, 1, -4)));
  }

  private readonly onDown = (e: PointerEvent): void => {
    this.dragging = { x: e.clientX, y: e.clientY };
    this.dom.setPointerCapture(e.pointerId);
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    this.lookYaw = clampAbs(this.lookYaw - (e.clientX - this.dragging.x) * 0.004, MAX_LOOK_YAW);
    this.lookPitch = clampAbs(
      this.lookPitch - (e.clientY - this.dragging.y) * 0.003,
      MAX_LOOK_PITCH,
    );
    this.dragging = { x: e.clientX, y: e.clientY };
  };

  private readonly onUp = (): void => {
    this.dragging = null;
  };
}
