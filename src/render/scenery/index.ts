import * as THREE from 'three';
import type { City } from '../../sim/city/generateCity';
import type { StreetLight } from '../../sim/city/props';
import type { Scenery } from '../../sim/city/scenery';
import { at, type Rect } from '../../sim/geometry';
import { toWorld } from '../coords';
import { addBridges } from './bridgeMesh';
import { LampGlows, WaterReflections, type LightSource } from './lightEffects';
import { buildNeon } from './neonMesh';
import { buildPlants } from './plantsMesh';
import { buildSigns } from './signsMesh';
import { SolidBuilder } from './solidBuilder';
import { addTerrain, buildWater, COLORS, type Gap } from './terrainMesh';

/**
 * Draws a waterfront city's scenery: land and water, bridges, forest, signs and neon.
 * Where each thing goes was decided by the simulation (src/sim/city/scenery); this
 * only turns that data into meshes. Everything is merged or instanced, so the whole
 * lot adds about a dozen draw calls.
 */

export interface SceneryView {
  group: THREE.Group;
  /** 0 (day) to 1 (night): neon, glows and reflections. */
  setNight(night: number): void;
  /** The sky the water mirrors: horizon colour, moon colour, direction to the moon. */
  setSky(horizon: string, moon: string, moonDir: THREE.Vector3): void;
  update(time: number, camera: THREE.Vector3): void;
  dispose(): void;
}

/** A street lamp's light sits this high, and this far out along its arm (m). */
const LAMP_HEIGHT = 6.2;
const LAMP_REACH = 1.8;
const LAMP_COLOR = new THREE.Color('#ffc98a');
/** Lights breathe by at most this much, over this many seconds: calm, never flashing. */
const BREATH_SECONDS = 7;
const BREATH_DEPTH = 0.18;

export function buildSceneryView(city: City, scenery: Scenery, groundHeight: number): SceneryView {
  const group = new THREE.Group();
  group.name = 'scenery';
  const solid = new SolidBuilder();
  const glow = new SolidBuilder();

  const bounds = cityRect(city);
  addTerrain(solid, glow, scenery.terrain, bounds, bridgeGaps(scenery));
  addRiverWalk(solid, scenery, bounds);
  addBridges(solid, glow, scenery.spans, scenery.terrain);
  const signs = buildSigns(scenery.signs, solid);

  const solidMaterial = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const solidMesh = solid.build(solidMaterial);
  solidMesh.name = 'scenery-solid';
  // Thin lines of light on the bridge. Dark by day; at night they glow (and bloom).
  const glowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const glowMesh = glow.build(glowMaterial);
  glowMesh.name = 'scenery-glow';

  const water = buildWater();
  const plants = buildPlants(scenery.forest, scenery.palms, scenery.benches, scenery.terrain);
  const neon = buildNeon(scenery.neon, groundHeight);
  const lampGlows = new LampGlows([...city.props.lights, ...scenery.lamps].map(lampSource));
  const reflections = new WaterReflections(scenery.waterLamps.map(lampSource));
  group.add(
    water.mesh,
    solidMesh,
    glowMesh,
    plants.group,
    signs.mesh,
    neon.group,
    reflections.mesh,
    lampGlows.mesh,
  );

  let night = 0;
  return {
    group,
    setNight(value) {
      night = value;
      signs.setNight(value);
      neon.setNight(value);
      lampGlows.setNight(value);
      reflections.setNight(value);
    },
    setSky(horizon, moon, moonDir) {
      water.setSky(horizon, moon, moonDir);
    },
    update(time, camera) {
      const breath =
        1 - BREATH_DEPTH * (0.5 + 0.5 * Math.sin((time * 2 * Math.PI) / BREATH_SECONDS));
      glowMaterial.color.setScalar(0.12 + night * 1.5 * breath);
      water.update(time);
      neon.update(time);
      reflections.update(time, camera);
    },
    dispose() {
      for (const mesh of [solidMesh, glowMesh]) mesh.geometry.dispose();
      solidMaterial.dispose();
      glowMaterial.dispose();
      water.dispose();
      plants.dispose();
      signs.dispose();
      neon.dispose();
      lampGlows.dispose();
      reflections.dispose();
    },
  };
}

/** The glowing end of a street lamp, as a light source for glows and reflections. */
function lampSource(lamp: StreetLight): LightSource {
  const head = {
    x: lamp.pos.x + Math.cos(lamp.heading) * LAMP_REACH,
    y: lamp.pos.y + Math.sin(lamp.heading) * LAMP_REACH,
  };
  return {
    pos: new THREE.Vector3(...toWorld(head, (lamp.base ?? 0) + LAMP_HEIGHT)),
    color: LAMP_COLOR,
  };
}

/** The rectangle of the city's outer streets. */
function cityRect(city: City): Rect {
  const lots = city.blocks.map((b) => b.bounds);
  return {
    minX: Math.min(...lots.map((r) => r.minX)),
    maxX: Math.max(...lots.map((r) => r.maxX)),
    minY: Math.min(...lots.map((r) => r.minY)),
    maxY: Math.max(...lots.map((r) => r.maxY)),
  };
}

/** Where street bridges land on the river's north bank: the railing leaves these open. */
function bridgeGaps(scenery: Scenery): Gap[] {
  return scenery.spans
    .filter((s) => s.kind !== 'causeway')
    .map((s) => [at(s.line, 0).x, s.halfWidth + 2.5]);
}

/** A paved walk along the river, under the lamps and benches the sim put there. */
function addRiverWalk(solid: SolidBuilder, scenery: Scenery, city: Rect): void {
  const y = scenery.terrain.riverNorthY;
  let from = city.minX - 20;
  const gaps = bridgeGaps(scenery).sort((a, b) => a[0] - b[0]);
  for (const [x, half] of [...gaps, [city.maxX + 20, 0] as Gap]) {
    const to = x - half;
    if (to > from) {
      solid.box({ x: (from + to) / 2, y: y + 4.5 }, 0, 0.15, to - from, 7, 0, COLORS.paving);
    }
    from = x + half;
  }
}
