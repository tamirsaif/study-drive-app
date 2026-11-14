import type { Rng } from '../rng';
import { sweptOver } from './wipers';

/**
 * Raindrops on the windshield: they land at random spots, grow a little, sometimes
 * slide slowly down the glass, and vanish when a wiper blade passes over them.
 * A fixed pool of drops is reused, so nothing is allocated while driving.
 *
 * Positions use the wiper module's glass coordinates (m): u across, v up.
 */

export const GLASS_HALF_WIDTH = 0.72;
export const GLASS_HEIGHT = 0.9;
/** How many drops land per second at full rain. */
const LANDING_RATE = 70;
/** Drops reach full size over this long (s), so they appear softly, never pop. */
const GROW_TIME = 0.35;
/** Big drops slide down the glass at about this speed (m/s). */
const SLIDE_SPEED = 0.03;

export interface Drop {
  u: number;
  v: number;
  /** Final radius (m). */
  radius: number;
  /** Seconds since landing; −1 means the slot is free. */
  age: number;
  /** Whether this drop slides down (only the bigger ones do). */
  slides: boolean;
}

export class Windshield {
  readonly drops: Drop[];
  private readonly rng: Rng;
  private pending = 0;
  private next = 0;

  constructor(rng: Rng, capacity = 220) {
    this.rng = rng;
    this.drops = Array.from({ length: capacity }, () => ({
      u: 0,
      v: 0,
      radius: 0,
      age: -1,
      slides: false,
    }));
  }

  /**
   * Moves time on by dt seconds.
   * @param rain 0 (dry) to 1 (full rain): how many drops land
   * @param bladeFrom blade angle at the start of the step
   * @param bladeTo blade angle at the end of the step
   */
  update(dt: number, rain: number, bladeFrom: number, bladeTo: number): void {
    for (const d of this.drops) {
      if (d.age < 0) continue;
      d.age += dt;
      if (d.slides && d.age > GROW_TIME) d.v -= SLIDE_SPEED * dt;
      if (d.v < 0 || sweptOver(d.u, d.v, bladeFrom, bladeTo)) d.age = -1;
    }
    // Landings accumulate fractionally, so a low rate still lands some drops.
    this.pending += LANDING_RATE * rain * dt;
    while (this.pending >= 1) {
      this.pending -= 1;
      this.land();
    }
  }

  /** 0 to 1: how grown a drop is (0 for a free slot). */
  static size(d: Drop): number {
    return d.age < 0 ? 0 : Math.min(1, d.age / GROW_TIME);
  }

  /** Reuses slots in turn; when all are taken, the oldest drop gives way. */
  private land(): void {
    const d = this.drops[this.next] as Drop;
    this.next = (this.next + 1) % this.drops.length;
    d.u = this.rng.range(-GLASS_HALF_WIDTH, GLASS_HALF_WIDTH);
    d.v = this.rng.range(0, GLASS_HEIGHT);
    d.radius = this.rng.range(0.003, 0.009);
    d.slides = d.radius > 0.007 && this.rng.chance(0.5);
    d.age = 0;
  }
}
