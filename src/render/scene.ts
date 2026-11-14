import * as THREE from 'three';
import { generateCity } from '../sim/city/generateCity';
import type { Seed } from '../sim/rng';
import type { RoutePreference } from '../sim/routing/randomWalk';
import { TripClock } from '../sim/trip/clock';
import { Trip } from '../sim/trip/trip';
import { poseAt, steeringWheelAngle } from '../sim/vehicle/pose';
import { turnSignalAt } from '../sim/vehicle/signals';
import { driveStore } from '../state/store';
import { DriverCamera } from './camera';
import { buildCar, type Car } from './carInterior';
import { buildCityMesh, type CityMesh } from './cityMesh';
import { toWorld, yawFromHeading } from './coords';

/** High-DPI screens would otherwise render up to 4× the pixels (see performance budget). */
const MAX_PIXEL_RATIO = 1.5;
/** Frames longer than this (s) are treated as this long, so smoothing never jumps. */
const MAX_FRAME_DT = 0.1;
/** How often the overlay's numbers are refreshed (ms). */
const STATUS_INTERVAL = 250;
const SKY = '#bcd3ea';

export interface DriveOptions {
  citySeed: Seed;
  tripSeed: Seed;
  minutes: number;
  preference: RoutePreference;
  /** Time multiplier for checking long trips quickly (1 = real time). */
  speedUp: number;
}

/**
 * Owns the Three.js renderer, the 3D city, the car and the camera, and runs the
 * render loop. It holds no game logic: each frame it asks the Trip where the car is
 * (driven by the real clock, never by counting frames) and draws that.
 * React only hands it a canvas and calls dispose() on unmount.
 */
export class SceneRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly canvas: HTMLCanvasElement;
  private readonly city: CityMesh;
  private readonly car: Car;
  private readonly view: DriverCamera;
  private readonly trip: Trip;
  private readonly clock = new TripClock();
  private readonly speedUp: number;
  private readonly resizeObserver: ResizeObserver;
  private stats: { begin(): void; end(): void; dom: HTMLElement } | null = null;
  private disposed = false;
  private lastFrameMs = 0;
  private lastStatusMs = 0;
  private lastSpeed = 0;
  private lastTripTime = 0;
  private accel = 0;

  constructor(canvas: HTMLCanvasElement, options: DriveOptions) {
    this.canvas = canvas;
    this.speedUp = options.speedUp;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));

    this.scene.background = new THREE.Color(SKY);
    // Fog hides the far edge of the city and lets the GPU skip distant detail.
    this.scene.fog = new THREE.Fog(SKY, 150, 900);
    this.scene.add(new THREE.HemisphereLight('#e4eeff', '#5f6b52', 1.6));
    const sun = new THREE.DirectionalLight('#fff1d6', 1.8);
    sun.position.set(300, 500, 200);
    this.scene.add(sun);

    const city = generateCity(options.citySeed);
    this.trip = new Trip({
      city,
      duration: options.minutes * 60,
      preference: options.preference,
      seed: options.tripSeed,
    });
    this.city = buildCityMesh(city);
    this.car = buildCar();
    this.scene.add(this.city.group, this.car.group);
    this.view = new DriverCamera(canvas);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();

    window.addEventListener('keydown', this.onKey);
    if (import.meta.env.DEV) void this.attachStats();
    driveStore.setState({ speedUp: this.speedUp, cameraMode: 'driver', arrivalError: null });
  }

  start(): void {
    if (!this.clock.started) this.clock.start(performance.now());
    // Hidden tabs need no special handling: browsers stop animation frames there by
    // themselves (saving battery), and the clock-driven trip catches up on return.
    // Listening for visibility events instead proved fragile: some embedded browsers
    // report "hidden" on load and never report "visible" again.
    this.renderer.setAnimationLoop(this.frame);
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('keydown', this.onKey);
    this.resizeObserver.disconnect();
    this.view.dispose();
    this.stats?.dom.remove();
    this.city.dispose();
    this.car.dispose();
    this.renderer.dispose();
  }

  private readonly frame = (): void => {
    this.stats?.begin();
    const now = performance.now();
    const dt = Math.min(MAX_FRAME_DT, (now - (this.lastFrameMs || now)) / 1000);
    this.lastFrameMs = now;

    // Trip time comes from the real clock; the trip catches up in fixed steps.
    const t = this.clock.elapsed(now) * this.speedUp;
    const trip = this.trip;
    trip.advanceTo(t);
    if (trip.time > this.lastTripTime) {
      this.accel = (trip.speed - this.lastSpeed) / (trip.time - this.lastTripTime);
      this.lastSpeed = trip.speed;
      this.lastTripTime = trip.time;
    }

    const s = trip.displayDistance(t);
    const pose = poseAt(trip.route, s, trip.speed);
    const signal = trip.phase === 'parked' ? null : turnSignalAt(trip.route, s);
    this.car.group.position.set(...toWorld(pose.pos));
    this.car.group.rotation.y = yawFromHeading(pose.heading);
    this.car.setSteering(steeringWheelAngle(pose.curvature));
    this.car.setSignal(signal, now / 1000);
    this.view.update(dt, this.car.group, pose, this.accel);

    this.renderer.render(this.scene, this.view.camera);
    this.stats?.end();

    if (now - this.lastStatusMs > STATUS_INTERVAL) {
      this.lastStatusMs = now;
      driveStore.setState({
        timeLeft: Math.max(0, trip.duration - t),
        phase: trip.phase,
        speedKmh: trip.speed * 3.6,
        signal,
        arrivalError: trip.arrivalTime === null ? null : trip.arrivalTime - trip.duration,
      });
    }
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'c' && e.key !== 'C') return;
    const mode = this.view.toggleMode();
    this.car.exterior.visible = mode === 'chase';
    this.car.cabin.visible = mode === 'driver';
    driveStore.setState({ cameraMode: mode });
  };

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.view.setAspect(width / height);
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
