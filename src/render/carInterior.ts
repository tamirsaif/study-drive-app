import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { TurnSignal } from '../sim/vehicle/signals';

/**
 * A simple low-poly car built from basic shapes, in the car's own coordinates:
 * forward is −z, up is +y, right is +x, and the origin is on the road under the
 * middle of the car. The driver sits on the left (right-hand traffic).
 */

/** Where the driver's eyes are, in car coordinates. */
export const DRIVER_HEAD = new THREE.Vector3(-0.37, 1.24, 0.2);

const TRIM = '#2b2e35';
const DASH = '#383c45';
const BODY = '#4f6d86';
/** Indicators blink about 85 times a minute, like a real car. */
const BLINK_PERIOD = 0.7;
const ARROW_ON = new THREE.Color('#3ddc62');
const ARROW_OFF = new THREE.Color('#1f3a26');

export interface Car {
  group: THREE.Group;
  /** Shown only in the chase view; from the driver's seat it would block the view. */
  exterior: THREE.Group;
  /** Shown only from the driver's seat; from outside it would poke through the body. */
  cabin: THREE.Group;
  setSteering(angle: number): void;
  setSignal(signal: TurnSignal, time: number): void;
  /** Moves the speedometer needle (km/h). */
  setSpeed(kmh: number): void;
  dispose(): void;
}

export function buildCar(): Car {
  const group = new THREE.Group();
  group.name = 'car';
  const trim = new THREE.MeshLambertMaterial({ color: TRIM });
  const dash = new THREE.MeshLambertMaterial({ color: DASH });
  const body = new THREE.MeshLambertMaterial({ color: BODY });
  const glass = new THREE.MeshLambertMaterial({ color: '#9fb6c8' });
  const seat = new THREE.MeshLambertMaterial({ color: '#30343c' });

  const box = (
    material: THREE.Material,
    size: [number, number, number],
    pos: [number, number, number],
    tiltX = 0,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...pos);
    mesh.rotation.x = tiltX;
    return mesh;
  };

  const rounded = (
    material: THREE.Material,
    size: [number, number, number],
    pos: [number, number, number],
    tiltX = 0,
  ): THREE.Mesh => {
    const radius = Math.min(...size) * 0.3;
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(...size, 3, radius), material);
    mesh.position.set(...pos);
    mesh.rotation.x = tiltX;
    return mesh;
  };

  // Dashboard, hood and windshield frame: what you see in front of you.
  const cabin = new THREE.Group();
  const interior = new THREE.Group();
  interior.add(
    rounded(dash, [1.55, 0.22, 0.6], [0, 0.8, -0.75]),
    rounded(dash, [0.34, 0.2, 0.16], [DRIVER_HEAD.x, 1.0, -0.7]), // gauge housing
    rounded(dash, [0.3, 0.32, 0.75], [0.02, 0.5, -0.2]), // centre console
    rounded(seat, [0.52, 0.14, 0.52], [0.37, 0.46, 0.25]), // passenger seat
    rounded(seat, [0.52, 0.68, 0.14], [0.37, 0.82, 0.55], 0.15),
    box(body, [1.6, 0.06, 1.7], [0, 0.78, -1.9], 0.06), // hood
    box(trim, [0.06, 0.9, 0.06], [-0.72, 1.22, -0.95], -0.6), // A-pillars
    box(trim, [0.06, 0.9, 0.06], [0.72, 1.22, -0.95], -0.6),
    box(trim, [1.55, 0.06, 0.1], [0, 1.72, -0.6]), // top of the windshield
    box(trim, [0.2, 0.06, 0.03], [0, 1.47, -0.62]), // rear-view mirror
    box(trim, [0.06, 0.45, 1.1], [-0.82, 0.75, 0.15]), // doors, up to the window sill
    box(trim, [0.06, 0.45, 1.1], [0.82, 0.75, 0.15]),
    box(body, [0.2, 0.11, 0.06], [-0.98, 1.08, -0.5]), // side mirrors
    box(body, [0.2, 0.11, 0.06], [0.98, 1.08, -0.5]),
  );
  cabin.add(interior);

  // Steering wheel: a ring with three spokes, tilted toward the driver.
  const column = new THREE.Group();
  column.position.set(DRIVER_HEAD.x, 0.93, -0.38);
  column.rotation.x = 0.3;
  const wheel = new THREE.Group();
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.018, 8, 28), trim));
  for (const angle of [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3]) {
    const spoke = box(trim, [0.17, 0.025, 0.015], [0, 0, 0]);
    spoke.rotation.z = angle - Math.PI / 2;
    spoke.position.set(
      Math.cos(angle - Math.PI / 2) * 0.09,
      Math.sin(angle - Math.PI / 2) * 0.09,
      0,
    );
    wheel.add(spoke);
  }
  wheel.add(
    new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 12).rotateX(Math.PI / 2), trim),
  );
  column.add(wheel);
  cabin.add(column);

  // Turn-signal arrows on the dash, just above the wheel.
  const arrow = (direction: 1 | -1): THREE.Mesh => {
    const shape = new THREE.Shape();
    shape.moveTo(0.035 * direction, 0);
    shape.lineTo(-0.015 * direction, 0.025);
    shape.lineTo(-0.015 * direction, -0.025);
    shape.closePath();
    const mesh = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      new THREE.MeshBasicMaterial({ color: ARROW_OFF.clone() }),
    );
    mesh.position.set(DRIVER_HEAD.x + 0.13 * direction, 1.05, -0.61);
    mesh.rotation.x = -0.15;
    return mesh;
  };
  const gauge = new Speedometer();
  gauge.mesh.position.set(DRIVER_HEAD.x, 1.05, -0.615);
  gauge.mesh.rotation.x = -0.15;
  cabin.add(gauge.mesh);

  const leftArrow = arrow(-1);
  const rightArrow = arrow(1);
  cabin.add(leftArrow, rightArrow);
  group.add(cabin);

  // A simple body for the chase view.
  const exterior = new THREE.Group();
  exterior.add(
    box(body, [1.8, 0.75, 4.4], [0, 0.6, -0.3]),
    box(glass, [1.6, 0.55, 2.2], [0, 1.25, 0.1]),
  );
  exterior.visible = false;
  group.add(exterior);

  const arrowColor = (mesh: THREE.Mesh): THREE.Color =>
    (mesh.material as THREE.MeshBasicMaterial).color;

  return {
    group,
    exterior,
    cabin,
    setSteering(angle) {
      wheel.rotation.z = angle;
    },
    setSpeed(kmh) {
      gauge.update(kmh);
    },
    setSignal(signal, time) {
      const on = signal !== null && time % BLINK_PERIOD < BLINK_PERIOD * 0.55;
      arrowColor(leftArrow).copy(on && signal === 'left' ? ARROW_ON : ARROW_OFF);
      arrowColor(rightArrow).copy(on && signal === 'right' ? ARROW_ON : ARROW_OFF);
    },
    dispose() {
      gauge.dispose();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          (obj.material as THREE.Material).dispose();
        }
      });
    },
  };
}

/**
 * The speedometer behind the wheel: a dial and needle drawn on a small canvas used as a
 * texture. Redrawn only when the shown speed changes, and self-lit so it's readable at night.
 */
class Speedometer {
  readonly mesh: THREE.Mesh;
  private readonly canvas = document.createElement('canvas');
  private readonly texture: THREE.CanvasTexture;
  private shown = -1;

  constructor() {
    this.canvas.width = 256;
    this.canvas.height = 128;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.2, 0.1),
      new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false }),
    );
    this.update(0);
  }

  update(kmh: number): void {
    const value = Math.round(kmh);
    if (value === this.shown) return;
    this.shown = value;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.fillStyle = '#10141c';
    ctx.fillRect(0, 0, w, h);
    // A 0–120 km/h dial across the bottom half of a circle.
    const cx = w / 2;
    const cy = h * 0.92;
    const r = h * 0.78;
    ctx.strokeStyle = '#3c4658';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI, 2 * Math.PI);
    ctx.stroke();
    ctx.strokeStyle = '#9aa6bb';
    ctx.lineWidth = 3;
    for (let v = 0; v <= 120; v += 20) {
      const a = Math.PI + (v / 120) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 12), cy + Math.sin(a) * (r - 12));
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }
    const a = Math.PI + (Math.min(120, Math.max(0, value)) / 120) * Math.PI;
    ctx.strokeStyle = '#ff8a3d';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * (r - 8), cy + Math.sin(a) * (r - 8));
    ctx.stroke();
    ctx.fillStyle = '#e9edf5';
    ctx.font = '600 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(value), cx, cy - 20);
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
