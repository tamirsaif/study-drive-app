import * as THREE from 'three';
import type { Rng } from '../sim/rng';
import { Windshield } from '../sim/weather/windshield';
import { BLADE_LENGTH, WIPER_PIVOTS } from '../sim/weather/wipers';

/**
 * Draws the windshield's raindrops and the two wiper blades. Where the drops are,
 * and where the blades point, comes from the sim (src/sim/weather); this only puts
 * them on the glass.
 *
 * The group's local frame is the glass itself: x across, y up the glass from its
 * bottom edge, z toward the driver. That matches the sim's (u, v) glass coordinates.
 */

/** Bottom-centre and top-centre of the glass, in car coordinates. */
const GLASS_BOTTOM = new THREE.Vector3(0, 0.91, -1.24);
const GLASS_TOP = new THREE.Vector3(0, 1.43, -0.56);
/** Drops sit just outside the glass, blades a little further out. */
const DROP_OFFSET = -0.004;
const BLADE_OFFSET = -0.012;

export class WindshieldView {
  readonly group = new THREE.Group();
  private readonly sim: Windshield;
  private readonly drops: THREE.InstancedMesh;
  private readonly dropMaterial: THREE.MeshBasicMaterial;
  private readonly blades: THREE.Group[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private bladeAngle = 0;

  constructor(rng: Rng) {
    this.sim = new Windshield(rng);
    this.group.position.copy(GLASS_BOTTOM);
    const along = GLASS_TOP.clone().sub(GLASS_BOTTOM);
    // Tilt the frame's y axis to run up the glass.
    this.group.rotation.x = Math.atan2(along.z, along.y);

    this.dropMaterial = new THREE.MeshBasicMaterial({
      map: dropTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.7,
    });
    this.drops = new THREE.InstancedMesh(
      new THREE.CircleGeometry(1, 10),
      this.dropMaterial,
      this.sim.drops.length,
    );
    this.drops.frustumCulled = false;
    // Drawn after the opaque cabin so they blend over the view, not under it.
    this.drops.renderOrder = 2;
    this.group.add(this.drops);

    const bladeMaterial = new THREE.MeshLambertMaterial({ color: '#16181c' });
    for (const pivot of WIPER_PIVOTS) {
      const arm = new THREE.Group();
      arm.position.set(pivot.u, pivot.v, BLADE_OFFSET);
      // The blade starts at the pivot and points along the arm's +x.
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(BLADE_LENGTH, 0.014, 0.012).translate(BLADE_LENGTH / 2, 0, 0),
        bladeMaterial,
      );
      arm.add(blade);
      this.group.add(arm);
      this.blades.push(arm);
    }
    this.writeDrops();
  }

  /**
   * @param dt seconds since the last frame
   * @param rain 0 to 1, how hard it is raining
   * @param bladeAngle where the wipers point now (radians, from the sim)
   * @param brightness how lit the drops look (they mostly reflect the sky)
   */
  update(dt: number, rain: number, bladeAngle: number, brightness: number): void {
    this.sim.update(dt, rain, this.bladeAngle, bladeAngle);
    this.bladeAngle = bladeAngle;
    for (const arm of this.blades) arm.rotation.z = bladeAngle;
    this.dropMaterial.color.setScalar(brightness);
    this.writeDrops();
  }

  dispose(): void {
    this.dropMaterial.map?.dispose();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
  }

  /** Copies each drop's spot and size into the instanced mesh; free slots get size 0. */
  private writeDrops(): void {
    this.sim.drops.forEach((d, i) => {
      const r = d.radius * Windshield.size(d);
      this.position.set(d.u, d.v, DROP_OFFSET);
      // Sliding drops stretch a little along their path.
      this.scale.set(r, d.slides ? r * 1.4 : r, 1);
      this.matrix.compose(this.position, this.turn, this.scale);
      this.drops.setMatrixAt(i, this.matrix);
    });
    this.drops.instanceMatrix.needsUpdate = true;
  }
}

/** A raindrop: mostly clear, with a bright rim and a highlight where light catches it. */
function dropTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const c = size / 2;
    const body = ctx.createRadialGradient(c, c, 0, c, c, c);
    body.addColorStop(0, 'rgba(200,210,225,0.10)');
    body.addColorStop(0.7, 'rgba(210,220,235,0.30)');
    body.addColorStop(0.92, 'rgba(235,240,250,0.75)');
    body.addColorStop(1, 'rgba(235,240,250,0)');
    ctx.fillStyle = body;
    ctx.fillRect(0, 0, size, size);
    const glint = ctx.createRadialGradient(c * 0.7, c * 0.65, 0, c * 0.7, c * 0.65, c * 0.3);
    glint.addColorStop(0, 'rgba(255,255,255,0.9)');
    glint.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glint;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
