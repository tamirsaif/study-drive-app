import * as THREE from 'three';
import type { LightSource } from './glows';

/**
 * A small pool of real point lights that follow the car.
 *
 * The street has about 40 lamps and 150 signs. Giving each a real light would make
 * every pixel add up 190 lights: far too slow for a laptop. But you only notice light
 * falling on things near you, so a few real lights are handed to the sources closest
 * to the car, and everything further away relies on its glow and reflection streak.
 *
 * Handovers are faded (about half a second out, then in) so lights never pop, and
 * the number of lights never changes (changing it would make Three.js rebuild every
 * shader, which stutters).
 */

const FADE_TIME = 0.5;
/** Re-pick the nearest sources this often (s): they change slowly at city speed. */
const REPICK_INTERVAL = 0.25;

interface Candidate extends LightSource {
  /** Peak brightness (candela) and reach (m) when this source has a light. */
  intensity: number;
  range: number;
}

interface Slot {
  light: THREE.PointLight;
  candidate: Candidate | null;
  level: number;
}

export class LightPool {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private wanted = new Set<Candidate>();
  private sinceRepick = Infinity;
  private readonly candidates: readonly Candidate[];

  constructor(candidates: readonly Candidate[], count: number) {
    this.candidates = candidates;
    this.group.name = 'light-pool';
    for (let i = 0; i < count; i++) {
      const light = new THREE.PointLight('#ffffff', 0, 30, 2);
      this.group.add(light);
      this.slots.push({ light, candidate: null, level: 0 });
    }
  }

  /** Lamps: warm, bright, far-reaching. Signs: their own colour, dimmer. */
  static candidatesFrom(lamps: readonly LightSource[], signs: readonly LightSource[]): Candidate[] {
    return [
      ...lamps.map((l) => ({ ...l, intensity: 70, range: 24 })),
      ...signs.filter((s) => s.size > 3).map((s) => ({ ...s, intensity: 6 * s.size, range: 14 })),
    ];
  }

  /**
   * @param focus where the car is, plus a bit ahead: light ahead matters more
   * @param dt real seconds since the last frame
   */
  update(focus: THREE.Vector3, dt: number): void {
    this.sinceRepick += dt;
    if (this.sinceRepick >= REPICK_INTERVAL) {
      this.sinceRepick = 0;
      this.wanted = this.nearest(focus);
    }
    const step = dt / FADE_TIME;
    const taken = new Set(this.slots.map((s) => s.candidate));
    for (const slot of this.slots) {
      if (slot.candidate && this.wanted.has(slot.candidate)) {
        slot.level = Math.min(1, slot.level + step);
      } else if (slot.level > 0) {
        slot.level = Math.max(0, slot.level - step);
      } else {
        // Free: take a wanted source nobody has yet.
        const next = [...this.wanted].find((c) => !taken.has(c)) ?? null;
        if (next) taken.add(next);
        slot.candidate = next;
        if (next) {
          slot.light.position.copy(next.pos);
          slot.light.color.copy(next.color);
          slot.light.distance = next.range;
        }
      }
      slot.light.intensity = slot.candidate ? slot.candidate.intensity * slot.level : 0;
    }
  }

  private nearest(focus: THREE.Vector3): Set<Candidate> {
    const scored = this.candidates.map((c) => ({ c, d: c.pos.distanceToSquared(focus) }));
    scored.sort((a, b) => a.d - b.d);
    return new Set(scored.slice(0, this.slots.length).map((s) => s.c));
  }

  dispose(): void {
    for (const slot of this.slots) slot.light.dispose();
  }
}
