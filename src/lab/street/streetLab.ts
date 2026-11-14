import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { LUTPass } from 'three/addons/postprocessing/LUTPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SSRPass } from 'three/addons/postprocessing/SSRPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { DriverCamera } from '../../render/camera';
import { buildCar, type Car } from '../../render/carInterior';
import { toWorld, yawFromHeading } from '../../render/coords';
import { Rain } from '../../render/rain';
import { WindshieldView } from '../../render/windshield';
import { createRng } from '../../sim/rng';
import { steeringWheelAngle } from '../../sim/vehicle/pose';
import { wiperAngle } from '../../sim/weather/wipers';
import {
  createLoaders,
  downloadedBytes,
  instanceModel,
  loadEnvironment,
  loadModels,
  loadPbrTextures,
  modelNamed,
  type Loaders,
} from './assets';
import { DriveLoop } from './driveLoop';
import { GlowSprites, ReflectionStreaks, type LightSource } from './glows';
import { estimateGpuMemory } from './gpuMemory';
import { gradeLut } from './grading';
import { buildStreetLayout, type PropPlacement } from './layout';
import { LightPool } from './lights';
import {
  addShopGlow,
  addWindows,
  CURTAIN_WINDOWS,
  FACADE_WINDOWS,
  nightUniforms,
} from './materials';
import { BUILDINGS, LAMP_HEAD, MATERIALS, PROPS } from './models';
import { buildNeonSigns, type NeonSigns } from './neon';
import { QUALITY, type QualityName, type ReflectionMode } from './quality';
import { Readout, type LabControls, type LabNumbers } from './readout';
import { buildSkyDome, buildSkyline, FOG_COLOR, SKY_RADIUS } from './sky';
import { buildStreetMesh, type StreetMesh } from './streetMesh';
import { Traffic } from './traffic';

/**
 * The single-street night test (?lab=street): a feasibility check for a realistic
 * neon night city. It draws one street as richly as we'd want the real game to look,
 * drives the car round it, and shows what it costs (fps, draw calls, triangles, GPU
 * memory, download, load time) under each quality preset.
 *
 * Nothing here is used by the real app; it only borrows the car, camera and rain.
 */

const MAX_FRAME_DT = 0.1;
const READOUT_INTERVAL = 500;
const TRAFFIC_CARS = 15;
const FOG_DENSITY = 0.0042;
const LAMP_COLOR = new THREE.Color('#ffc98a');

/**
 * Screen density. `?dpr=1` pretends to be a plain 1080p laptop screen, so a Retina
 * Mac can measure what a typical Windows laptop would render.
 */
function screenPixelRatio(): number {
  const forced = Number(new URLSearchParams(window.location.search).get('dpr'));
  return forced > 0 ? forced : window.devicePixelRatio;
}

export interface StreetLabHandle {
  dispose(): void;
}

/** Starts the lab in `container`. Loading is asynchronous; dispose() works at any time. */
export function mountStreetLab(container: HTMLElement): StreetLabHandle {
  const lab = new StreetLab(container);
  void lab.load();
  return { dispose: () => lab.dispose() };
}

class StreetLab {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly canvas: HTMLCanvasElement;
  private readonly scene = new THREE.Scene();
  private readonly view: DriverCamera;
  private readonly car: Car;
  private readonly loop = new DriveLoop();
  private readonly layout = buildStreetLayout();
  private readonly loaders: Loaders;
  private readonly readout: Readout;
  private readonly resizeObserver: ResizeObserver;
  private readonly rain = new Rain(createRng('lab-rain'));
  private readonly windshield = new WindshieldView(createRng('lab-windshield'));
  private readonly headlights = new THREE.SpotLight('#fff4dc', 160, 70, 0.42, 0.6, 2);
  private readonly velocity = new THREE.Vector3();
  private readonly lut: THREE.Data3DTexture;
  private controls: LabControls = {
    quality: 'high',
    reflections: 'fake',
    environment: 'probe',
    rain: true,
    paused: false,
  };
  /** What shiny surfaces reflect (see EnvironmentMode). */
  private probe: THREE.Texture | null = null;
  private hdri: Promise<THREE.Texture> | null = null;
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private street: StreetMesh | null = null;
  private neon: NeonSigns | null = null;
  private traffic: Traffic | null = null;
  private lights: LightPool | null = null;
  private streaks: ReflectionStreaks | null = null;
  private lightSources: { lamps: LightSource[]; signs: LightSource[] } | null = null;
  private readonly disposables: { dispose(): void }[] = [];
  private disposed = false;
  private started = false;
  /** Car clock: real seconds of driving, frozen while paused. */
  private driveTime = 0;
  private lastFrameMs = 0;
  private lastRenderMs = 0;
  private lastReadoutMs = 0;
  private framesSinceReadout = 0;
  private cpuMsSum = 0;
  private loadSeconds = 0;
  private lastNumbers: LabNumbers | null = null;

  constructor(container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, {
      width: '100%',
      height: '100%',
      display: 'block',
      touchAction: 'none',
    });
    container.appendChild(this.canvas);
    // Anti-aliasing happens in the effects' own render target (see buildComposer).
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.info.autoReset = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.loaders = createLoaders(this.renderer);

    this.scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);

    this.scene.add(new THREE.HemisphereLight('#3a3f66', '#120c14', 0.35));

    this.view = new DriverCamera(this.canvas);
    this.view.camera.far = SKY_RADIUS * 1.3;
    this.car = buildCar();
    this.car.group.rotation.order = 'YXZ';
    this.car.cabin.add(this.windshield.group);
    this.headlights.position.set(0, 0.8, -2.4);
    this.headlights.target.position.set(0, 0, -30);
    this.car.group.add(this.headlights, this.headlights.target);
    this.showOutside(false);
    this.scene.add(this.car.group, this.rain.mesh);

    this.lut = new THREE.Data3DTexture(gradeLut(32), 32, 32, 32);
    this.lut.format = THREE.RGBAFormat;
    this.lut.type = THREE.UnsignedByteType;
    this.lut.minFilter = this.lut.magFilter = THREE.LinearFilter;
    this.lut.wrapS = this.lut.wrapT = this.lut.wrapR = THREE.ClampToEdgeWrapping;
    this.lut.unpackAlignment = 1;
    this.lut.needsUpdate = true;

    this.readout = new Readout(this.controls, (c) => this.applyControls(c));
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas);
    window.addEventListener('keydown', this.onKey);
    // Hooks for measuring from the browser console or an automated check.
    (window as unknown as { streetLab?: unknown }).streetLab = {
      numbers: () => this.lastNumbers,
      scene: this.scene,
      renderer: this.renderer,
      set: (c: Partial<LabControls>) => this.applyControls({ ...this.controls, ...c }),
      benchmark: (frames?: number) => this.benchmark(frames),
    };
  }

  /**
   * Milliseconds per frame with the screen's 60 Hz limit removed.
   *
   * fps can't read above the refresh rate, so on a fast machine every preset shows
   * "60". Here we stop the normal loop, draw `frames` frames back to back, then read
   * one pixel: that forces the program to wait until the GPU has really finished.
   * Total time / frames = what one frame costs, CPU and GPU together.
   * (WebGL's GPU timer isn't trustworthy on Apple's Metal backend, so we don't use it.)
   */
  private benchmark(frames = 60): number {
    if (!this.composer) return NaN;
    this.renderer.setAnimationLoop(null);
    const gl = this.renderer.getContext();
    const pixel = new Uint8Array(4);
    const finish = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    // Warm up first so shader compiles don't count.
    this.composer.render();
    finish();
    const start = performance.now();
    for (let i = 0; i < frames; i++) this.composer.render();
    finish();
    const ms = (performance.now() - start) / frames;
    this.renderer.setAnimationLoop(this.frame);
    return ms;
  }

  async load(): Promise<void> {
    const [asphalt, paving, buildings, props] = await Promise.all([
      loadPbrTextures(this.loaders, 'asphalt_02', this.renderer),
      loadPbrTextures(this.loaders, 'concrete_pavement', this.renderer),
      loadModels(this.loaders, 'buildings.glb'),
      loadModels(this.loaders, 'props.glb'),
    ]);
    if (this.disposed) return;
    this.scene.add(buildSkyDome());
    const skyline = buildSkyline(this.layout.skyline);
    this.scene.add(skyline);

    this.street = buildStreetMesh(asphalt, paving);
    this.scene.add(this.street.group);
    this.disposables.push(this.street);

    this.dressMaterials(buildings);
    this.dressMaterials(props);
    this.placeBuildings(buildings);
    const lamps = this.placeProps(props);

    this.neon = buildNeonSigns(this.layout.signs);
    this.scene.add(this.neon.group);
    this.disposables.push(this.neon);
    this.lightSources = { lamps, signs: this.neon.sources };

    const halos = new GlowSprites(
      [
        ...lamps.map((l) => ({ ...l, size: 1.3 })),
        ...this.neon.sources.map((s) => ({ ...s, size: s.size * 0.9 })),
      ],
      0.4,
    );
    this.scene.add(halos.mesh);
    this.disposables.push(halos);

    this.traffic = new Traffic(this.loop, props, TRAFFIC_CARS);
    this.scene.add(this.traffic.group);
    this.disposables.push(this.traffic);

    this.probe = this.bakeReflectionProbe();
    this.applyControls(this.controls);
    this.resize();
    this.renderer.setAnimationLoop(this.frame);
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('keydown', this.onKey);
    this.resizeObserver.disconnect();
    this.readout.dispose();
    this.view.dispose();
    for (const d of this.disposables) d.dispose();
    this.lights?.dispose();
    this.streaks?.dispose();
    this.composer?.dispose();
    this.car.dispose();
    this.rain.dispose();
    this.windshield.dispose();
    this.lut.dispose();
    this.loaders.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }

  /** Gives the loaded models' materials their night shaders, by material name. */
  private dressMaterials(gltf: GLTF): void {
    gltf.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const material = object.material as THREE.MeshStandardMaterial;
      if (material.userData.dressed) return;
      material.userData.dressed = true;
      if (material.name === MATERIALS.facade) addWindows(material, FACADE_WINDOWS);
      else if (material.name === MATERIALS.curtain) addWindows(material, CURTAIN_WINDOWS);
      else if (material.name === MATERIALS.shopGlass) addShopGlow(material);
    });
  }

  private placeBuildings(gltf: GLTF): void {
    const quat = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    BUILDINGS.forEach((spec, model) => {
      const transforms = this.layout.buildings
        .filter((b) => b.model === model)
        .map((b) => {
          const [x, , z] = toWorld(b.pos);
          // Models face +z; turning by heading + PI/2 points +z along the heading.
          quat.setFromAxisAngle(up, b.facing + Math.PI / 2);
          return new THREE.Matrix4().compose(
            new THREE.Vector3(x, 0, z),
            quat,
            new THREE.Vector3(b.scale.x, b.scale.y, b.scale.z),
          );
        });
      if (transforms.length === 0) return;
      for (const mesh of instanceModel(modelNamed(gltf, spec.name), transforms))
        this.scene.add(mesh);
    });
  }

  /** Street furniture; returns the lamps' light positions. */
  private placeProps(gltf: GLTF): LightSource[] {
    const quat = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const lamps: LightSource[] = [];
    const byKind = new Map<string, PropPlacement[]>();
    for (const p of this.layout.props) byKind.set(p.kind, [...(byKind.get(p.kind) ?? []), p]);
    for (const kind of PROPS) {
      const placements = byKind.get(kind);
      if (!placements) continue;
      const transforms = placements.map((p) => {
        const [x, , z] = toWorld(p.pos);
        quat.setFromAxisAngle(up, p.facing + Math.PI / 2);
        return new THREE.Matrix4().compose(
          new THREE.Vector3(x, p.base, z),
          quat,
          new THREE.Vector3(1, 1, 1),
        );
      });
      for (const mesh of instanceModel(modelNamed(gltf, kind), transforms)) this.scene.add(mesh);
      if (kind === 'lamp') {
        for (const t of transforms) {
          lamps.push({
            pos: new THREE.Vector3(0, LAMP_HEAD.y - 0.15, LAMP_HEAD.z).applyMatrix4(t),
            color: LAMP_COLOR,
            size: 1,
          });
        }
      }
    }
    return lamps;
  }

  /** Applies the panel's switches; rebuilds the effects only when needed. */
  private applyControls(next: LabControls): void {
    const before = this.controls;
    this.controls = next;
    if (!this.lightSources) return;
    const preset = QUALITY[next.quality];
    const qualityChanged = !this.composer || before.quality !== next.quality;
    if (qualityChanged || !this.lights) {
      this.lights?.group.removeFromParent();
      this.lights?.dispose();
      this.lights = new LightPool(
        LightPool.candidatesFrom(this.lightSources.lamps, this.lightSources.signs),
        preset.lights,
      );
      this.scene.add(this.lights.group);
    }
    if (!this.streaks) {
      this.streaks = new ReflectionStreaks([
        ...this.lightSources.lamps,
        ...this.lightSources.signs,
      ]);
      this.scene.add(this.streaks.mesh);
    }
    this.streaks.mesh.visible = next.reflections === 'fake';
    if (qualityChanged || before.reflections !== next.reflections)
      this.buildComposer(next.quality, next.reflections);
    nightUniforms.uWet.value = next.rain ? 1 : 0.7;
    this.rain.setAmount(next.rain ? 1 : 0, 0.45);
    void this.applyEnvironment(next);
  }

  /**
   * Renders the finished street once, all round a point above the middle of the road,
   * into a reflection map ("reflection probe"). Glass and wet tarmac then reflect this
   * street's own darkness and neon, at no download cost and no per-frame cost.
   */
  private bakeReflectionProbe(): THREE.Texture {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.car.group.visible = false;
    this.rain.mesh.visible = false;
    const probe = pmrem.fromScene(this.scene, 0.02, 0.5, SKY_RADIUS * 1.2, {
      size: 256,
      position: new THREE.Vector3(0, 6, 0),
    }).texture;
    this.car.group.visible = true;
    this.rain.mesh.visible = true;
    pmrem.dispose();
    this.disposables.push(probe);
    return probe;
  }

  private async applyEnvironment(controls: LabControls): Promise<void> {
    if (controls.environment === 'probe') {
      this.scene.environment = this.probe;
      this.scene.environmentIntensity = 1;
      return;
    }
    // The downloaded HDRI is far brighter than this street; on wet, shiny surfaces it
    // would wash everything out, so it only adds a faint sheen.
    this.hdri ??= loadEnvironment(this.loaders, this.renderer).then((t) => {
      this.disposables.push(t);
      return t;
    });
    const hdri = await this.hdri;
    if (this.controls.environment !== 'hdri' || this.disposed) return;
    this.scene.environment = hdri;
    this.scene.environmentIntensity = 0.06;
  }

  /**
   * The chain of full-screen effects:
   * scene (or screen-space reflections) → bloom → tone mapping → colour grading.
   * It renders in half-float colour so bright neon can be "brighter than white" and
   * bloom only picks up the truly bright parts.
   */
  private buildComposer(quality: QualityName, reflections: ReflectionMode): void {
    const preset = QUALITY[quality];
    this.composer?.dispose();
    this.renderer.setPixelRatio(Math.min(screenPixelRatio(), preset.pixelRatio));
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: preset.msaa,
    });
    const composer = new EffectComposer(this.renderer, target);
    const camera = this.view.camera;
    if (reflections === 'ssr' && this.street) {
      const ssr = new SSRPass({
        renderer: this.renderer,
        scene: this.scene,
        camera,
        width: size.x,
        height: size.y,
        selects: this.street.reflective,
        groundReflector: null,
      });
      ssr.maxDistance = 60;
      ssr.thickness = 0.03;
      ssr.opacity = 0.6;
      composer.addPass(ssr);
    } else {
      composer.addPass(new RenderPass(this.scene, camera));
    }
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.85, 0.55, 0.92);
    composer.addPass(this.bloom);
    composer.addPass(new OutputPass());
    if (preset.grading) composer.addPass(new LUTPass({ lut: this.lut, intensity: 1 }));
    this.composer = composer;
    this.resize();
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.view.setAspect(width / height);
    if (!this.composer) return;
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(width, height);
    // Bloom is a blur, so it can run at a fraction of the resolution. (Its setSize
    // halves whatever it's given.)
    const scale = QUALITY[this.controls.quality].bloomScale * 2;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.bloom?.setSize(size.x * scale, size.y * scale);
  }

  private readonly frame = (): void => {
    const now = performance.now();
    const preset = QUALITY[this.controls.quality];
    // Low-power mode: skip screen refreshes to hold 30 fps.
    if (preset.fpsCap > 0 && now - this.lastRenderMs < 1000 / preset.fpsCap - 2) return;
    this.lastRenderMs = now;
    const cpuStart = performance.now();
    this.renderer.info.reset();
    const dt = Math.min(MAX_FRAME_DT, (now - (this.lastFrameMs || now)) / 1000);
    this.lastFrameMs = now;
    if (!this.controls.paused) this.driveTime += dt;

    const t = this.driveTime;
    nightUniforms.uTime.value = now / 1000;
    const pose = this.loop.poseAt(t);
    this.car.group.position.set(...toWorld(pose.pos, 0));
    this.car.group.rotation.set(pose.pitch, yawFromHeading(pose.heading), 0);
    this.car.setSteering(steeringWheelAngle(pose.curvature));
    this.car.setSpeed(this.controls.paused ? 0 : pose.speed * 3.6);
    const accel = this.controls.paused ? 0 : this.loop.accelAt(this.loop.distanceAt(t));
    this.view.update(dt, this.car.group, pose, accel);
    const eye = this.view.camera.position;

    this.traffic?.update(t);
    // Lights go to the sources around a point a little ahead of the car.
    const ahead = new THREE.Vector3(0, 0, -12).applyMatrix4(this.car.group.matrixWorld);
    this.lights?.update(ahead, dt);
    this.streaks?.update(eye, 0.6);
    this.scene.getObjectByName('sky')?.position.copy(eye);

    const speed = this.controls.paused ? 0 : pose.speed;
    this.car.group.getWorldDirection(this.velocity).multiplyScalar(-speed);
    this.rain.update(now / 1000, eye, this.velocity);
    this.windshield.update(
      dt,
      this.controls.rain ? 1 : 0,
      wiperAngle(now / 1000, this.controls.rain),
      0.45,
    );

    this.composer?.render();
    this.cpuMsSum += performance.now() - cpuStart;
    this.framesSinceReadout++;

    if (!this.started) {
      // Time from opening the page until the first full frame.
      this.started = true;
      this.loadSeconds = now / 1000;
    }
    if (now - this.lastReadoutMs >= READOUT_INTERVAL) this.updateReadout(now);
  };

  private updateReadout(now: number): void {
    const elapsed = (now - this.lastReadoutMs) / 1000;
    const frames = this.framesSinceReadout;
    const { calls, triangles } = this.renderer.info.render;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const passes = this.composer ? [this.composer, ...this.composer.passes] : [];
    const gpu = estimateGpuMemory(this.scene, passes, {
      width: size.x,
      height: size.y,
      samples: 1,
    });
    const bytes = downloadedBytes();
    this.lastNumbers = {
      fps: this.lastReadoutMs ? frames / elapsed : 0,
      frameMs: frames ? this.cpuMsSum / frames : 0,
      drawCalls: calls,
      triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      gpuMB: gpu.total / 2 ** 20,
      labMB: bytes.lab / 1e6,
      totalMB: bytes.total / 1e6,
      loadSeconds: this.loadSeconds,
      width: size.x,
      height: size.y,
      pixelRatio: this.renderer.getPixelRatio(),
    };
    this.readout.show(this.lastNumbers);
    this.lastReadoutMs = now;
    this.framesSinceReadout = 0;
    this.cpuMsSum = 0;
  }

  /** Outside views show the car body; the driver's view shows the cabin. */
  private showOutside(outside: boolean): void {
    this.car.exterior.visible = outside;
    this.car.cabin.visible = !outside;
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'c' && e.key !== 'C') return;
    this.showOutside(this.view.toggleMode() === 'chase');
  };
}
