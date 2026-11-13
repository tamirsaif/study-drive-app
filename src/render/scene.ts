import * as THREE from 'three';

/** High-DPI screens would otherwise render up to 4× the pixels (see performance budget). */
const MAX_PIXEL_RATIO = 1.5;

/** Cube spin speed in radians per second. */
const SPIN_SPEED = 0.6;

/**
 * Rotation for a given elapsed time. Derived from the clock, never from a frame count,
 * so a throttled or hidden tab still shows the right pose when it comes back.
 */
export function cubeAngleAt(elapsedSeconds: number): number {
  return (elapsedSeconds * SPIN_SPEED) % (Math.PI * 2);
}

/**
 * Owns the Three.js renderer, scene and render loop. Plain TypeScript: React only
 * hands it a canvas and calls dispose() on unmount.
 */
export class SceneRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  private readonly cube: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
  private readonly startTime = performance.now();
  private readonly resizeObserver: ResizeObserver;
  private stats: { begin(): void; end(): void; dom: HTMLElement } | null = null;
  private readonly canvas: HTMLCanvasElement;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));

    this.scene.background = new THREE.Color('#1d2333');
    this.camera.position.set(0, 1.2, 3.5);
    this.camera.lookAt(0, 0, 0);

    this.scene.add(new THREE.HemisphereLight('#cfe3ff', '#2a2a35', 0.8));
    const sun = new THREE.DirectionalLight('#ffe7c4', 2);
    sun.position.set(3, 4, 2);
    this.scene.add(sun);

    this.cube = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: '#f2a65a', flatShading: true }),
    );
    this.scene.add(this.cube);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();

    document.addEventListener('visibilitychange', this.onVisibilityChange);
    if (import.meta.env.DEV) void this.attachStats();
  }

  start(): void {
    if (!document.hidden) this.renderer.setAnimationLoop(this.frame);
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.resizeObserver.disconnect();
    this.stats?.dom.remove();
    this.cube.geometry.dispose();
    this.cube.material.dispose();
    this.renderer.dispose();
  }

  private readonly frame = (): void => {
    this.stats?.begin();
    const elapsed = (performance.now() - this.startTime) / 1000;
    const angle = cubeAngleAt(elapsed);
    this.cube.rotation.set(angle * 0.5, angle, 0);
    this.renderer.render(this.scene, this.camera);
    this.stats?.end();
  };

  /** Stop drawing in hidden tabs to save battery; the clock keeps time regardless. */
  private readonly onVisibilityChange = (): void => {
    if (document.hidden) this.renderer.setAnimationLoop(null);
    else this.start();
  };

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** fps meter, dev builds only. Dynamic import keeps it out of the production bundle. */
  private async attachStats(): Promise<void> {
    const { default: Stats } = await import('stats.js');
    if (this.disposed) return;
    const stats = new Stats();
    stats.showPanel(0);
    document.body.appendChild(stats.dom);
    this.stats = stats;
  }
}
