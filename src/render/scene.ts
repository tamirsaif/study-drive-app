import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { occupiedSpots } from '../sim/city/props';
import { createRng } from '../sim/rng';
import type { ParkingSpot } from '../sim/roads/types';
import { Signal, signalPlansFor } from '../sim/traffic/signals';
import { STEP, type Trip } from '../sim/trip/trip';
import { poseAt, roadWheelAngle, steeringWheelAngle } from '../sim/vehicle/pose';
import { turnSignalAt } from '../sim/vehicle/signals';
import { wiperAngle } from '../sim/weather/wipers';
import { TIME_OF_DAY, type Settings, type TimeOfDay, type Weather } from '../state/persistence';
import { photoStore } from '../state/photos';
import { satelliteFor, setSatellite } from '../state/satellite';
import type { Session } from '../state/session';
import { driveStore } from '../state/store';
import { DriverCamera } from './camera';
import { setCarSky } from './cars/carMaterial';
import { buildCar, type Car } from './carInterior';
import { buildCityMesh, type CityMesh } from './cityMesh';
import { toWorld, yawFromHeading } from './coords';
import { SKY_RADIUS, SkyDome, sunDirection, type LightingPreset } from './environment';
import { GpsScreen } from './gpsScreen';
import { beachSpot, photoSpots, timeOfDaySpot, type PhotoSpot } from './photoSpots';
import { Rain } from './rain';
import { SHADOW_ONLY_LAYER, ShadowCasters } from './shadowCasters';
import { PeopleView } from './people/peopleView';
import { FreeCamera } from './freeCamera';
import { PedestrianWorld, type CrossingGate } from '../sim/pedestrians/walkers';
import { crowdFor } from '../state/session';
import { exploreStore } from '../state/explore';
import { TrafficView } from './traffic';
import { TrafficLightsView } from './trafficLights';
import { environmentFor, type Environment } from './weather';
import { WindshieldView } from './windshield';
import { setBuildingSky } from './buildingMaterial';

/** High-DPI screens would otherwise render up to 4× the pixels (see performance budget). */
const MAX_PIXEL_RATIO = 1.5;
/** Frames longer than this (s) are treated as this long, so smoothing never jumps. */
const MAX_FRAME_DT = 0.1;
/** How often the overlay's numbers are refreshed (ms). */
const STATUS_INTERVAL = 250;
/** The sun's shadow covers this far around the car (m); beyond it, fog takes over. */
const SHADOW_RANGE = 90;
const SHADOW_MAP_SIZE = 2048;
/**
 * Setup-screen camera: a slow sweep behind and to the street side of the parked car.
 * A full circle would pass through the buildings next to the curb.
 */
const ORBIT_RADIUS = 10;
const ORBIT_HEIGHT = 3.5;
const ORBIT_SWAY = 0.6; // radians either side of the middle position
const ORBIT_SPEED = 0.12; // radians per second, of the sweep's phase
/** Home screen pictures: size (pixels), JPEG quality, and a pause so the page shows first. */
const PHOTO_WIDTH = 960;
const PHOTO_HEIGHT = 600;
const PHOTO_QUALITY = 0.85;
const PHOTO_DELAY = 250;

/**
 * 'drive' shows the session's current trip from the driver's seat.
 * 'preview' is the setup screen's background: the car parked, the camera circling it.
 * 'explore' is the explorer (?explore): no trip, a free camera, people round it.
 */
export type SceneMode = 'drive' | 'preview' | 'explore';
/**
 * Satellite picture for the maps: at most this many pixels per meter and pixels on its
 * long side, taken in square tiles from this high up, a moment after the page shows.
 */
const SATELLITE_SCALE = 2;
const SATELLITE_MAX = 4096;
const SATELLITE_TILE = 1024;
const SATELLITE_HEIGHT = 450;
const SATELLITE_DELAY = 700;
/** What shows through the water from above (matches the maps' sea colour). */
const SATELLITE_SEA = '#30546e';
/** The explorer's view moving faster than this (m/s) is a jump: people refill after it. */
const JUMP_SPEED = 150;
/** The explorer starts this high over the middle of the city (m). */
const EXPLORE_START_HEIGHT = 120;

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
  /** AI cars (drives with traffic only) and the traffic lights (always). */
  private readonly trafficView: TrafficView | null;
  /** People on the sidewalks (drives with pedestrians, and the explorer). */
  private readonly peopleView: PeopleView | null;
  /** The explorer's free camera and its own people (no trip, so no traffic world). */
  private readonly freeCamera: FreeCamera | null = null;
  private readonly explorePeople: PedestrianWorld | null = null;
  private peopleClock = 0;
  private lastFlyId = 0;
  private satelliteTimer = 0;
  /** The explorer's people: where they were last centred, and a jump to settle after. */
  private peopleFocus: { x: number; y: number } | null = null;
  private peopleJumped = false;
  private readonly lightsView: TrafficLightsView;
  /** Draws only nearby buildings, trees and poles into the sun's shadows. */
  private readonly shadowCasters: ShadowCasters;
  /** The setup screen has no trip, so its lights just follow their fixed schedule. */
  private readonly previewSignals: Signal[] | null;
  private readonly session: Session;
  private readonly mode: SceneMode;
  /** Kept even after the session finishes it, so the last frame can still be drawn. */
  private readonly trip: Trip | null;
  private readonly parkedAt: ParkingSpot;
  private readonly resizeObserver: ResizeObserver;
  private readonly sky = new SkyDome();
  private readonly sun = new THREE.DirectionalLight();
  private readonly hemi = new THREE.HemisphereLight();
  private readonly headlights = new THREE.SpotLight('#fff4dc', 0, 90, 0.5, 0.55, 1);
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly rain = new Rain(createRng('rain'));
  private readonly windshield = new WindshieldView(createRng('windshield'));
  /** The car's velocity (m/s), for the slant of the rain. */
  private readonly velocity = new THREE.Vector3();
  private env: Environment = environmentFor('afternoon', 'clear');
  private preset: LightingPreset = this.env.lighting;
  private unsubscribe: () => void = () => undefined;
  private stats: { begin(): void; end(): void; dom: HTMLElement } | null = null;
  /** Dev builds: a fixed camera for looking round the city from the console. */
  private debugView: [THREE.Vector3, THREE.Vector3] | null = null;
  private disposed = false;
  /** The last frame's draw calls and triangles. */
  private lastInfo = { calls: 0, triangles: 0 };
  private exploreGate: CrossingGate = { crossingClear: () => true };
  private photoTimer: number | undefined;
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
    this.renderer.info.autoReset = false;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));

    // One shadow-casting light (the sun), following the car: shadows only where you look.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    const shadowCam = this.sun.shadow.camera;
    shadowCam.left = -SHADOW_RANGE;
    shadowCam.right = SHADOW_RANGE;
    shadowCam.top = SHADOW_RANGE;
    shadowCam.bottom = -SHADOW_RANGE;
    shadowCam.near = 10;
    shadowCam.far = 900;
    this.sun.shadow.bias = -0.0005;
    // The sun also sees the shadow-only stand-ins (see shadowCasters.ts).
    shadowCam.layers.enable(SHADOW_ONLY_LAYER);
    this.scene.add(this.sun, this.sun.target, this.hemi, this.sky.mesh);
    // Fog hides the far edge of the city and lets the GPU skip distant detail.
    this.scene.fog = new THREE.Fog('#ffffff', 150, 900);

    const city = session.city;
    this.trip = mode === 'drive' ? session.trip() : null;
    // The setup screen shows the car parked in a free curb spot near the middle.
    const taken = occupiedSpots(city.props);
    const curbSpots = city.parking.filter((p) => p.kind === 'curb' && !taken.has(p.id));
    this.parkedAt =
      this.trip?.startSpot ?? (curbSpots[Math.floor(curbSpots.length / 2)] as ParkingSpot);

    this.city = buildCityMesh(city);
    const world = this.trip?.traffic ?? null;
    this.trafficView = world ? new TrafficView(world) : null;
    this.previewSignals = world ? null : signalPlansFor(city).map((plan) => new Signal(plan));
    if (mode === 'explore') {
      // People cross only on red, judged by the lights' fixed schedule.
      const signals = new Map((this.previewSignals ?? []).map((sg) => [sg.plan.node, sg]));
      const { timeOfDay, weather } = exploreStore.getState();
      this.explorePeople = new PedestrianWorld(
        city,
        crowdFor(timeOfDay, weather),
        createRng('explore-people'),
      );
      this.exploreGate = {
        crossingClear: (c, seconds) =>
          (signals.get(c.node)?.redTimeLeft(c.edge) ?? seconds) >= seconds,
      };
      this.freeCamera = new FreeCamera(canvas);
      const b = city.bounds;
      this.freeCamera.jumpTo(
        { x: (b.minX + b.maxX) / 2, y: b.minY + (b.maxY - b.minY) * 0.3 },
        EXPLORE_START_HEIGHT,
        Math.PI / 2,
        -0.45,
      );
    }
    const people = world?.people ?? this.explorePeople;
    this.peopleView = people ? new PeopleView(people) : null;
    this.lightsView = new TrafficLightsView(city, world?.signals ?? this.previewSignals ?? []);
    this.car = buildCar();
    this.gps = new GpsScreen(city);
    // The GPS is the car's big centre screen.
    this.car.gpsMount.add(this.gps.mesh);
    this.car.cabin.add(this.windshield.group);
    // Headlights: a single spotlight, switched on by the night setting.
    this.headlights.position.set(0, 0.8, -2.4);
    this.headlights.target.position.set(0, 0, -30);
    this.car.group.add(this.headlights, this.headlights.target);
    this.car.group.rotation.order = 'YXZ';
    this.scene.add(this.city.group, this.car.group, this.rain.mesh, this.lightsView.group);
    if (this.trafficView) this.scene.add(this.trafficView.group);
    if (this.peopleView) this.scene.add(this.peopleView.group);
    this.shadowCasters = new ShadowCasters([this.city.group, this.lightsView.group], SHADOW_RANGE);
    this.scene.add(this.shadowCasters.group);
    this.view = new DriverCamera(canvas);
    this.showOutside(mode !== 'drive');
    // The explorer has no car of its own.
    this.car.group.visible = mode !== 'explore';

    // Bloom: a soft glow around bright things (lit windows, lamps) at sunset and night.
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.view.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0, 0.35, 1);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.applyEnvironment(
      mode === 'explore' ? exploreStore.getState() : session.store.getState().settings,
    );
    if (mode === 'explore') {
      this.unsubscribe = exploreStore.subscribe((now, before) => {
        if (now.timeOfDay !== before.timeOfDay || now.weather !== before.weather) {
          this.applyEnvironment(now);
        }
      });
    }
    // On the setup screen, changing the time of day or weather updates the preview
    // straight away. During a trip both stay fixed.
    if (mode === 'preview') {
      this.unsubscribe = session.store.subscribe((state, previous) => {
        const now = state.settings;
        const before = previous.settings;
        if (now.timeOfDay !== before.timeOfDay || now.weather !== before.weather) {
          this.applyEnvironment(now);
        }
      });
    }

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();

    if (mode === 'drive') window.addEventListener('keydown', this.onKey);
    if (import.meta.env.DEV) {
      void this.attachStats();
      (window as unknown as { sceneCity?: unknown }).sceneCity = city;
      (window as unknown as { sceneCar?: unknown }).sceneCar = this.car;
      (window as unknown as { scenePeople?: unknown }).scenePeople =
        world?.people ?? this.explorePeople;
      (window as unknown as { sceneGraph?: unknown }).sceneGraph = this.scene;
      // Draws one frame now, even while the tab is hidden (for measuring).
      (window as unknown as { sceneFrame?: unknown }).sceneFrame = (): void => this.frame();
      // sceneLook(x, y, height, toX, toY, toHeight) in map meters; sceneLook() resets.
      (window as unknown as { sceneLook?: unknown }).sceneLook = (...v: number[]): void => {
        const [x = 0, y = 0, h = 2, tx = 0, ty = 0, th = 0] = v;
        this.debugView =
          v.length === 0
            ? null
            : [
                new THREE.Vector3(...toWorld({ x, y }, h)),
                new THREE.Vector3(...toWorld({ x: tx, y: ty }, th)),
              ];
      };
    }
    driveStore.setState({ cameraMode: 'driver' });
  }

  start(): void {
    // Hidden tabs need no special handling: browsers stop animation frames there by
    // themselves (saving battery), and the clock-driven trip catches up on return.
    // Listening for visibility events instead proved fragile: some embedded browsers
    // report "hidden" on load and never report "visible" again.
    this.renderer.setAnimationLoop(this.frame);
    // The maps' satellite picture, once per city (it survives this engine).
    if (!satelliteFor(this.session.city)) {
      this.satelliteTimer = window.setTimeout(() => this.takeSatellite(), SATELLITE_DELAY);
    }
    // The home screen's pictures, once per page (they survive this engine).
    if (this.mode === 'preview' && !photoStore.getState().ready) {
      this.photoTimer = window.setTimeout(() => this.takePhotos(), PHOTO_DELAY);
    }
  }

  /**
   * Takes still pictures of the city for the home screen: views from round the map
   * (see photoSpots.ts), each at its own time of day, and one view at all four times
   * of day. All in one go, while the home screen covers the canvas; then the setup
   * screen's own look is put back.
   */
  takePhotos(): void {
    if (this.disposed) return;
    const spots = photoSpots(this.session.city);
    const tod = timeOfDaySpot(spots);
    const { clientWidth, clientHeight } = this.canvas;
    this.renderer.setSize(PHOTO_WIDTH, PHOTO_HEIGHT, false);
    this.composer.setSize(PHOTO_WIDTH, PHOTO_HEIGHT);
    this.bloom.resolution.set(PHOTO_WIDTH / 2, PHOTO_HEIGHT / 2);
    this.view.setAspect(PHOTO_WIDTH / PHOTO_HEIGHT);
    const gallery = spots.map((spot) => ({
      url: this.photo(spot, spot.timeOfDay, spot.weather),
      timeOfDay: spot.timeOfDay,
    }));
    const timeOfDay: Partial<Record<TimeOfDay, string>> = {};
    if (tod) for (const t of TIME_OF_DAY) timeOfDay[t] = this.photo(tod, t, 'clear');
    const shore = beachSpot(this.session.city);
    const beach = shore ? this.photo(shore, shore.timeOfDay, shore.weather) : null;

    // Back to the setup screen's own view.
    this.applyEnvironment(this.session.store.getState().settings);
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.resize();
    photoStore.setState({ ready: true, gallery, timeOfDay, beach });
  }

  /** One picture from `spot` at a time of day, as a JPEG data URL. */
  private photo(spot: PhotoSpot, timeOfDay: TimeOfDay, weather: Weather): string {
    this.applyEnvironment({ timeOfDay, weather });
    const camera = this.view.camera;
    camera.position.set(...toWorld(spot.eye, spot.eyeHeight));
    const target = new THREE.Vector3(...toWorld(spot.target, spot.targetHeight));
    camera.lookAt(target);
    // The sun's shadows follow the view, the way they normally follow the car.
    const dir = sunDirection(this.preset);
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).addScaledVector(dir, 400);
    if (this.env.shadows) this.shadowCasters.update(target, dir);
    const t = performance.now() / 1000;
    this.city.update(t, camera.position);
    this.sky.mesh.position.copy(camera.position);
    this.rain.update(t, camera.position, this.velocity);
    if (this.preset.bloomStrength > 0) this.composer.render();
    else this.renderer.render(this.scene, camera);
    return this.canvas.toDataURL('image/jpeg', PHOTO_QUALITY);
  }

  /**
   * Photographs the whole city straight down in clear afternoon light, tile by tile, for
   * the maps (see state/satellite.ts). No shadows, fog, sky, people, traffic or own car:
   * just the streets, roofs, parks and water. Takes a fraction of a second, once.
   */
  takeSatellite(): void {
    if (this.disposed) return;
    const city = this.session.city;
    const b = city.bounds;
    const width = b.maxX - b.minX;
    const height = b.maxY - b.minY;
    const scale = Math.min(SATELLITE_SCALE, SATELLITE_MAX / Math.max(width, height));
    const out = document.createElement('canvas');
    out.width = Math.ceil(width * scale);
    out.height = Math.ceil(height * scale);
    const ctx = out.getContext('2d');
    if (!ctx) return;

    // Set the scene up for it (and remember how to put it back).
    const hidden: THREE.Object3D[] = [this.sky.mesh, this.car.group, this.rain.mesh];
    if (this.peopleView) hidden.push(this.peopleView.group);
    if (this.trafficView) hidden.push(this.trafficView.group);
    const wasVisible = hidden.map((o) => o.visible);
    const fog = this.scene.fog;
    const pixelRatio = this.renderer.getPixelRatio();
    this.applyEnvironment({ timeOfDay: 'afternoon', weather: 'clear' });
    for (const o of hidden) o.visible = false;
    this.scene.fog = null;
    // Water seen straight down is nearly black (it only shines at a low angle); from a
    // satellite it should read as sea.
    const water = this.scene.getObjectByName('water') as THREE.Mesh | undefined;
    const deep = (water?.material as THREE.ShaderMaterial | undefined)?.uniforms?.uDeep;
    const deepWas = deep ? (deep.value as THREE.Color).clone() : null;
    if (deep) (deep.value as THREE.Color).set(SATELLITE_SEA);
    // The sun's shadow area is moved far off the map, so nothing is shadowed but the
    // light still comes from the sun's direction.
    const dir = sunDirection(this.preset);
    this.sun.target.position.set(1e5, 0, 1e5);
    this.sun.position.copy(this.sun.target.position).addScaledVector(dir, 400);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(SATELLITE_TILE, SATELLITE_TILE, false);

    const tile = SATELLITE_TILE / scale; // meters per tile
    const camera = new THREE.OrthographicCamera(
      -tile / 2,
      tile / 2,
      tile / 2,
      -tile / 2,
      1,
      SATELLITE_HEIGHT + 20,
    );
    camera.up.set(0, 0, -1); // north at the top of the picture
    const t = performance.now() / 1000;
    for (let row = 0; row * tile < height; row++) {
      for (let col = 0; col * tile < width; col++) {
        const center = { x: b.minX + (col + 0.5) * tile, y: b.maxY - (row + 0.5) * tile };
        camera.position.set(...toWorld(center, SATELLITE_HEIGHT));
        camera.lookAt(...toWorld(center, 0));
        camera.updateMatrixWorld();
        this.city.update(t, camera.position);
        this.renderer.render(this.scene, camera);
        ctx.drawImage(this.canvas, col * SATELLITE_TILE, row * SATELLITE_TILE);
      }
    }

    // Back to how it was.
    hidden.forEach((o, i) => (o.visible = wasVisible[i] ?? true));
    this.scene.fog = fog;
    if (deep && deepWas) (deep.value as THREE.Color).copy(deepWas);
    this.applyEnvironment(
      this.mode === 'explore' ? exploreStore.getState() : this.session.store.getState().settings,
    );
    this.renderer.setPixelRatio(pixelRatio);
    this.resize();
    setSatellite(city, { canvas: out, area: b, scale });
  }

  dispose(): void {
    this.disposed = true;
    window.clearTimeout(this.photoTimer);
    window.clearTimeout(this.satelliteTimer);
    this.unsubscribe();
    this.renderer.setAnimationLoop(null);
    if (this.mode === 'drive') window.removeEventListener('keydown', this.onKey);
    this.resizeObserver.disconnect();
    this.view.dispose();
    this.freeCamera?.dispose();
    this.stats?.dom.remove();
    this.city.dispose();
    this.trafficView?.dispose();
    this.peopleView?.dispose();
    this.shadowCasters.dispose();
    this.lightsView.dispose();
    this.car.dispose();
    this.gps.dispose();
    this.sky.dispose();
    this.rain.dispose();
    this.windshield.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }

  private readonly frame = (): void => {
    this.stats?.begin();
    // Count every pass of the frame (shadows, scene, bloom) together.
    this.renderer.info.reset();
    const now = performance.now();
    const dt = Math.min(MAX_FRAME_DT, (now - (this.lastFrameMs || now)) / 1000);
    this.lastFrameMs = now;
    if (this.trip) this.drawDrive(now, dt, this.trip);
    else if (this.freeCamera) this.drawExplore(now, dt, this.freeCamera);
    else this.drawPreview(now);
    this.followWithSun();
    this.city.update(now / 1000, this.view.camera.position);
    // The sky dome and the rain always surround the camera.
    this.sky.mesh.position.copy(this.view.camera.position);
    this.rain.update(now / 1000, this.view.camera.position, this.velocity);
    // Bloom costs extra work, so it's only switched on when the preset uses it.
    if (this.preset.bloomStrength > 0) this.composer.render();
    else this.renderer.render(this.scene, this.view.camera);
    this.stats?.end();
    this.lastInfo = { ...this.renderer.info.render };
    // Dev builds: expose the frame's cost for checking the performance budget.
    if (import.meta.env.DEV) {
      const { calls, triangles } = this.renderer.info.render;
      (window as unknown as { renderInfo?: unknown }).renderInfo = { calls, triangles };
    }
  };

  /**
   * Applies the time of day and weather: sky, sun, ambient light, fog, glow, bloom,
   * shadows, rain, wet roads and how far the camera sees.
   */
  private applyEnvironment({ timeOfDay, weather }: Pick<Settings, 'timeOfDay' | 'weather'>): void {
    const env = environmentFor(timeOfDay, weather, this.session.look);
    const p = env.lighting;
    this.env = env;
    this.preset = p;
    this.sky.apply(p);
    setCarSky(p);
    this.sun.color.set(p.sunColor);
    this.sun.intensity = p.sunIntensity;
    this.hemi.color.set(p.hemiSky);
    this.hemi.groundColor.set(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity;
    const fog = this.scene.fog as THREE.Fog;
    fog.color.set(p.fogColor);
    fog.near = p.fogNear;
    fog.far = p.fogFar;
    this.city.setNight(p.night);
    this.trafficView?.setNight(p.night);
    this.peopleView?.setNight(p.night);
    this.peopleView?.setRain(env.rain > 0);
    this.car.setNight(p.night);
    this.headlights.intensity = p.night * 30;
    this.bloom.strength = p.bloomStrength;
    this.bloom.threshold = p.bloomThreshold;
    // Overcast: no crisp sun shadows, which also skips the shadow pass entirely.
    this.sun.castShadow = env.shadows;
    this.city.setWet(env.wet);
    this.city.setSky(p.skyHorizon, p.sunColor, sunDirection(p));
    // Window glass mirrors the sky.
    setBuildingSky(p.skyTop, p.skyHorizon);
    this.rain.setAmount(env.rain, this.ambientBrightness());
    // Don't draw what the fog hides anyway; the sky dome shrinks to stay in range.
    const camera = this.view.camera;
    camera.far = env.viewDistance;
    camera.updateProjectionMatrix();
    this.sky.mesh.scale.setScalar(Math.min(1, (env.viewDistance * 0.9) / SKY_RADIUS));
  }

  /** Roughly how lit the world is, 0.4 (night) to 1 (day), for rain and drops. */
  private ambientBrightness(): number {
    return 1 - 0.6 * this.preset.night;
  }

  /** Keeps the sun (and its shadow area) centred on the car, or the explorer's view. */
  private followWithSun(): void {
    const target = this.freeCamera ? this.exploreFocus() : this.car.group.position;
    const dir = sunDirection(this.preset);
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).addScaledVector(dir, 400);
    if (this.env.shadows) this.shadowCasters.update(target, dir);
  }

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
    // Other cars and people are drawn the same fraction of a step behind as the car.
    const alpha = Math.min(1, Math.max(0, (t - trip.time) / STEP));
    this.trafficView?.update(alpha, this.view.camera.position, dt);
    if (trip.traffic) this.lightsView.update(trip.traffic.signals);
    const signal = trip.phase === 'parked' ? null : turnSignalAt(trip.route, s);
    this.car.group.position.set(...toWorld(pose.pos, pose.height));
    this.car.group.rotation.set(pose.pitch, yawFromHeading(pose.heading), 0);
    this.car.setSteering(steeringWheelAngle(pose.curvature));
    this.car.setWheels(s, roadWheelAngle(pose.curvature));
    this.car.setSignal(signal, now / 1000);
    this.car.setSpeed(trip.phase === 'parked' ? 0 : trip.speed * 3.6);
    const timeLeft = Math.max(0, trip.duration - t);
    this.gps.update(now, trip.route, s, pose.heading, timeLeft, trip.phase !== 'cruising');
    this.view.update(dt, this.car.group, pose, this.accel);
    if (this.debugView) {
      // Dev tool (sceneLook): a fixed camera instead of the driver's view. The camera
      // may ride inside the car, so the eye is turned into the car's own coordinates.
      const [eye, target] = this.debugView;
      const camera = this.view.camera;
      camera.parent?.updateMatrixWorld();
      camera.position.copy(camera.parent ? camera.parent.worldToLocal(eye.clone()) : eye);
      camera.lookAt(target);
    }
    // After the camera has moved: people out of its view aren't drawn.
    this.peopleView?.update(alpha, this.view.camera, now / 1000);
    // Forward is the car's −z axis.
    const speed = trip.phase === 'parked' ? 0 : trip.speed;
    this.car.group.getWorldDirection(this.velocity).multiplyScalar(-speed);
    this.windshield.update(
      dt,
      this.env.rain,
      wiperAngle(now / 1000, this.env.wipers),
      this.ambientBrightness(),
    );

    if (now - this.lastStatusMs > STATUS_INTERVAL) {
      this.lastStatusMs = now;
      driveStore.setState({ timeLeft, phase: trip.phase, speedKmh: trip.speed * 3.6, signal });
    }
  }

  /** The explorer: the free camera, the lights on their schedule, people round the view. */
  private drawExplore(now: number, dt: number, free: FreeCamera): void {
    const state = exploreStore.getState();
    if (state.flyTo && state.flyTo.id !== this.lastFlyId) {
      this.lastFlyId = state.flyTo.id;
      free.flyTo(state.flyTo, state.flyTo.height, state.flyTo.look);
      this.peopleJumped = true;
    }
    free.update(dt, this.view.camera);
    if (this.previewSignals) {
      for (const signal of this.previewSignals) signal.syncTo(now / 1000);
      this.lightsView.update(this.previewSignals);
    }
    // People step on the sim's fixed step, from real time, around the spot in view.
    const people = this.explorePeople;
    if (people && state.people) {
      this.peopleClock += dt;
      const focus = this.exploreFocus();
      const at = { x: focus.x, y: -focus.z };
      // After a jump (a fly-to, or gliding far), refill round the new spot once the view
      // settles, rather than leaving it empty until people stroll in from 70 m away.
      const last = this.peopleFocus;
      const moved = last ? Math.hypot(at.x - last.x, at.y - last.y) : 0;
      this.peopleFocus = at;
      if (moved > JUMP_SPEED * Math.max(dt, 1e-3)) this.peopleJumped = true;
      else if (this.peopleJumped && !free.flying && moved < 0.5) {
        this.peopleJumped = false;
        people.refill();
      }
      while (this.peopleClock >= STEP) {
        this.peopleClock -= STEP;
        people.step(STEP, at, free.heading, this.exploreGate);
      }
      const alpha = this.peopleClock / STEP;
      this.peopleView?.update(alpha, this.view.camera, now / 1000);
    }
    if (this.peopleView) this.peopleView.group.visible = state.people;

    if (now - this.lastStatusMs > STATUS_INTERVAL) {
      this.lastStatusMs = now;
      const { calls, triangles } = this.lastInfo;
      exploreStore.setState({
        camera: { x: free.eye.x, y: free.eye.y, height: free.eye.h, heading: free.heading },
        calls,
        triangles,
      });
    }
  }

  /**
   * The ground point the explorer is looking at (or under the camera when looking up),
   * no further than a block or two away: where people walk and the sun's shadows fall.
   */
  private exploreFocus(): THREE.Vector3 {
    const camera = this.view.camera;
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const h = camera.position.y;
    const reach = dir.y < -0.05 ? Math.min(h / -dir.y, 120) : 0;
    return camera.position.clone().addScaledVector(dir, reach).setY(0);
  }

  /** The parked car, with the camera slowly sweeping around its street side. */
  private drawPreview(now: number): void {
    if (this.previewSignals) {
      for (const signal of this.previewSignals) signal.syncTo(now / 1000);
      this.lightsView.update(this.previewSignals);
    }
    const spot = this.parkedAt;
    this.car.group.position.set(...toWorld(spot.pos));
    this.car.group.rotation.y = yawFromHeading(spot.heading);
    if (this.debugView) {
      const [eye, target] = this.debugView;
      this.view.camera.position.copy(eye);
      this.view.camera.lookAt(target);
      return;
    }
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

  /** Outside views hide the cabin; the driver's view shows it. */
  private showOutside(outside: boolean): void {
    this.car.showOutside(outside);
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
    this.composer.setSize(width, height);
    // Bloom at half resolution: it's a blur anyway, and it halves the cost.
    this.bloom.resolution.set(width / 2, height / 2);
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
