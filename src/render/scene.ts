import * as THREE from 'three';
import type { ParkingSpot } from '../sim/roads/types';
import type { Trip } from '../sim/trip/trip';
import { poseAt, steeringWheelAngle } from '../sim/vehicle/pose';
import { turnSignalAt } from '../sim/vehicle/signals';
import type { Session } from '../state/session';
import { driveStore } from '../state/store';
import { DriverCamera } from './camera';
import { buildCar, type Car } from './carInterior';
import { buildCityMesh, type CityMesh } from './cityMesh';
import { toWorld, yawFromHeading } from './coords';
import { GpsScreen } from './gpsScreen';

/** High-DPI screens would otherwise render up to 4× the pixels (see performance budget). */
const MAX_PIXEL_RATIO = 1.5;
/** Frames longer than this (s) are treated as this long, so smoothing never jumps. */
const MAX_FRAME_DT = 0.1;
/** How often the overlay's numbers are refreshed (ms). */
const STATUS_INTERVAL = 250;
const SKY = '#bcd3ea';
/**
 * Setup-screen camera: a slow sweep behind and to the street side of the parked car.
 * A full circle would pass through the buildings next to the curb.
 */
const ORBIT_RADIUS = 10;
const ORBIT_HEIGHT = 3.5;
const ORBIT_SWAY = 0.6; // radians either side of the middle position
const ORBIT_SPEED = 0.12; // radians per second, of the sweep's phase

/**
 * 'drive' shows the session's current trip from the driver's seat.
 * 'preview' is the setup screen's background: the car parked, the camera circling it.
 */
export type SceneMode = 'drive' | 'preview';

/**
 * Owns the Three.js renderer, the 3D city, the car and the camera, and runs the
 * render loop. It holds no game logic: each frame it asks the session for the trip
 * time (from the real clock, never from counting frames), moves the trip to that
 * time, and draws where the car is. React only hands it a canvas and the session,
 * and calls dispose() on unmount.
 */
export class SceneRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly canvas: HTMLCanvasElement;
  private readonly city: CityMesh;
  private readonly car: Car;
  private readonly view: DriverCamera;
  private readonly gps: GpsScreen;
  private readonly session: Session;
  private readonly mode: SceneMode;
  /** Kept even after the session finishes it, so the last frame can still be drawn. */
  private readonly trip: Trip | null;
  private readonly parkedAt: ParkingSpot;
  private readonly resizeObserver: ResizeObserver;
  private stats: { begin(): void; end(): void; dom: HTMLElement } | null = null;
  private disposed = false;
  private lastFrameMs = 0;
  private lastStatusMs = 0;
  private lastSpeed = 0;
  private lastTripTime = 0;
  private accel = 0;

  constructor(canvas: HTMLCanvasElement, session: Session, mode: SceneMode) {
    this.canvas = canvas;
    this.session = session;
    this.mode = mode;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));

    this.scene.background = new THREE.Color(SKY);
    // Fog hides the far edge of the city and lets the GPU skip distant detail.
    this.scene.fog = new THREE.Fog(SKY, 150, 900);
    this.scene.add(new THREE.HemisphereLight('#e4eeff', '#5f6b52', 1.6));
    const sun = new THREE.DirectionalLight('#fff1d6', 1.8);
    sun.position.set(300, 500, 200);
    this.scene.add(sun);

    const city = session.city;
    this.trip = mode === 'drive' ? session.trip() : null;
    // The setup screen shows the car parked in a fixed curb spot near the middle.
    const curbSpots = city.parking.filter((p) => p.kind === 'curb');
    this.parkedAt =
      this.trip?.startSpot ?? (curbSpots[Math.floor(curbSpots.length / 2)] as ParkingSpot);

    this.city = buildCityMesh(city);
    this.car = buildCar();
    this.gps = new GpsScreen(city);
    // The GPS sits on top of the dash, in the middle, turned slightly toward the driver.
    this.gps.mesh.position.set(0.05, 0.985, -0.62);
    this.gps.mesh.rotation.set(-0.3, -0.25, 0, 'YXZ');
    this.car.cabin.add(this.gps.mesh);
    this.scene.add(this.city.group, this.car.group);
    this.view = new DriverCamera(canvas);
    if (mode === 'preview') this.showOutside(true);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();

    if (mode === 'drive') window.addEventListener('keydown', this.onKey);
    if (import.meta.env.DEV) void this.attachStats();
    driveStore.setState({ cameraMode: 'driver' });
  }

  start(): void {
    // Hidden tabs need no special handling: browsers stop animation frames there by
    // themselves (saving battery), and the clock-driven trip catches up on return.
    // Listening for visibility events instead proved fragile: some embedded browsers
    // report "hidden" on load and never report "visible" again.
    this.renderer.setAnimationLoop(this.frame);
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    if (this.mode === 'drive') window.removeEventListener('keydown', this.onKey);
    this.resizeObserver.disconnect();
    this.view.dispose();
    this.stats?.dom.remove();
    this.city.dispose();
    this.car.dispose();
    this.gps.dispose();
    this.renderer.dispose();
  }

  private readonly frame = (): void => {
    this.stats?.begin();
    const now = performance.now();
    const dt = Math.min(MAX_FRAME_DT, (now - (this.lastFrameMs || now)) / 1000);
    this.lastFrameMs = now;
    if (this.trip) this.drawDrive(now, dt, this.trip);
    else this.drawPreview(now);
    this.renderer.render(this.scene, this.view.camera);
    this.stats?.end();
  };

  private drawDrive(now: number, dt: number, trip: Trip): void {
    // Trip time comes from the session's clock (frozen while paused); the trip
    // catches up in fixed steps. After the session finishes the trip, keep the last pose.
    const t = this.session.trip() === trip ? this.session.tripTime() : trip.time;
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
    const timeLeft = Math.max(0, trip.duration - t);
    this.gps.update(now, trip.route, s, pose.heading, timeLeft, trip.phase !== 'cruising');
    this.view.update(dt, this.car.group, pose, this.accel);

    if (now - this.lastStatusMs > STATUS_INTERVAL) {
      this.lastStatusMs = now;
      driveStore.setState({ timeLeft, phase: trip.phase, speedKmh: trip.speed * 3.6, signal });
    }
  }

  /** The parked car, with the camera slowly sweeping around its street side. */
  private drawPreview(now: number): void {
    const spot = this.parkedAt;
    this.car.group.position.set(...toWorld(spot.pos));
    this.car.group.rotation.y = yawFromHeading(spot.heading);
    // Behind-left of the car (it's parked at the right-hand curb, so left is the road).
    const angle =
      spot.heading + (3 * Math.PI) / 4 + ORBIT_SWAY * Math.sin((now / 1000) * ORBIT_SPEED);
    const eye = {
      x: spot.pos.x + Math.cos(angle) * ORBIT_RADIUS,
      y: spot.pos.y + Math.sin(angle) * ORBIT_RADIUS,
    };
    this.view.camera.position.set(...toWorld(eye, ORBIT_HEIGHT));
    this.view.camera.lookAt(...toWorld(spot.pos, 1));
  }

  /** Outside views show the car body; the driver's view shows the cabin. */
  private showOutside(outside: boolean): void {
    this.car.exterior.visible = outside;
    this.car.cabin.visible = !outside;
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'c' && e.key !== 'C') return;
    const mode = this.view.toggleMode();
    this.showOutside(mode === 'chase');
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
