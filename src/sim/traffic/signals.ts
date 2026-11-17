import type { City } from '../city/generateCity';
import { at, dot, endDirection, type Vec2 } from '../geometry';
import { PROFILES } from '../roads/profiles';
import { CRUISE_SHARE } from '../routing/speeds';
import { isSignalNode } from './junctions';

/**
 * Traffic lights with simple timed phases.
 *
 * Each light splits its approaches into two groups, one per street direction
 * (say north–south and east–west), and serves them in turn:
 *   group 0 green → yellow → all red → group 1 green → yellow → all red → ...
 * The arterial gets the longer green. Lights along an arterial are offset by
 * distance ÷ cruise speed, a "green wave": a car at cruising speed tends to arrive
 * at each light just as it turns green.
 *
 * A light can also be asked to serve one group right now (`request`). That is how the
 * final minutes keep lights green for the player, like the pre-emption real lights do
 * for ambulances: the other group gets its yellow and all-red, then the requested
 * group turns green and stays green for as long as the request continues.
 */

export type LightColor = 'green' | 'yellow' | 'red';
type Stage = 'green' | 'yellow' | 'allRed';

/**
 * Long enough that a car too close to stop when the light turns yellow (braking at
 * about 1.5 m/s² from 60 km/h) is through before the cross street gets green.
 */
export const YELLOW_TIME = 4;
export const ALL_RED_TIME = 1.5;
/** Green lengths (s): main street, side street, or two arterials crossing. */
const MAIN_GREEN = 26;
const SIDE_GREEN = 14;
const EVEN_GREEN = 20;
/** Speed the green wave is timed for: normal cruise on an arterial. */
const WAVE_SPEED = PROFILES.arterial.speedLimit * CRUISE_SHARE;
/** Approaches within 45° of the reference direction belong to group 0. */
const SAME_AXIS = Math.cos(Math.PI / 4);

export interface SignalPlan {
  node: number;
  pos: Vec2;
  /** Incoming edge ids served together. */
  groups: [number[], number[]];
  /** Green time of each group (s). */
  greens: [number, number];
  /** Trip time at which group 0's green starts (modulo the cycle). */
  offset: number;
}

export const cycleLength = (plan: SignalPlan): number =>
  plan.greens[0] + plan.greens[1] + 2 * (YELLOW_TIME + ALL_RED_TIME);

export class Signal {
  readonly plan: SignalPlan;
  /** The group being served (in all-red: the group that just finished). */
  group: 0 | 1 = 0;
  stage: Stage = 'green';
  /** Seconds spent in the current stage. */
  elapsed = 0;
  private wanted: 0 | 1 | null = null;
  private readonly groupByEdge = new Map<number, 0 | 1>();

  constructor(plan: SignalPlan, startTime = 0) {
    this.plan = plan;
    for (const e of plan.groups[0]) this.groupByEdge.set(e, 0);
    for (const e of plan.groups[1]) this.groupByEdge.set(e, 1);
    this.startAt(startTime);
  }

  /** Which group an incoming edge belongs to, or −1 if it doesn't enter here. */
  groupOf(edge: number): 0 | 1 | -1 {
    return this.groupByEdge.get(edge) ?? -1;
  }

  colorFor(edge: number): LightColor {
    const g = this.groupOf(edge);
    if (g !== this.group || this.stage === 'allRed') return 'red';
    return this.stage === 'green' ? 'green' : 'yellow';
  }

  /**
   * How much longer an incoming edge's light stays red on the fixed schedule (s), or
   * 0 if it's green or yellow now. Pedestrians use it to cross only when there's time
   * to reach the far side before cars on that street get green.
   */
  redTimeLeft(edge: number): number {
    const g = this.groupOf(edge);
    if (g === -1) return 0;
    const other = g === 0 ? 1 : 0;
    const { greens } = this.plan;
    if (this.group === g) {
      // Its own turn: only red during the all-red that follows its yellow.
      if (this.stage !== 'allRed') return 0;
      return ALL_RED_TIME - this.elapsed + greens[other] + YELLOW_TIME + ALL_RED_TIME;
    }
    if (this.stage === 'green') {
      return Math.max(0, greens[other] - this.elapsed) + YELLOW_TIME + ALL_RED_TIME;
    }
    if (this.stage === 'yellow') return YELLOW_TIME - this.elapsed + ALL_RED_TIME;
    return Math.max(0, ALL_RED_TIME - this.elapsed);
  }

  /** Ask for `group` to be green as soon as safely possible. Lasts for one step. */
  request(group: 0 | 1): void {
    this.wanted = group;
  }

  step(dt: number): void {
    this.elapsed += dt;
    const wanted = this.wanted;
    this.wanted = null;
    if (this.stage === 'green') {
      if (wanted === this.group) return; // held green
      if (wanted !== null || this.elapsed >= this.plan.greens[this.group]) {
        this.enter('yellow', wanted === null ? this.plan.greens[this.group] : this.elapsed);
      }
    } else if (this.stage === 'yellow') {
      if (this.elapsed >= YELLOW_TIME) this.enter('allRed', YELLOW_TIME);
    } else if (this.elapsed >= ALL_RED_TIME) {
      // Normally the other group is next; a request can bring the same group back.
      const next = wanted ?? (this.group === 0 ? 1 : 0);
      this.enter('green', ALL_RED_TIME);
      this.group = next;
    }
  }

  /** Moves to `stage`, keeping any overshoot so the cycle doesn't drift. */
  private enter(stage: Stage, used: number): void {
    this.stage = stage;
    this.elapsed = Math.max(0, this.elapsed - used);
  }

  /**
   * Jumps to the state the fixed schedule has at time t (ignoring any requests). Used
   * where lights only need to look right, like the setup screen's preview.
   */
  syncTo(t: number): void {
    this.startAt(t);
  }

  /** Sets the state the fixed schedule has at time t. */
  private startAt(t: number): void {
    const { greens, offset } = this.plan;
    const cycle = cycleLength(this.plan);
    let p = (((t - offset) % cycle) + cycle) % cycle;
    for (const group of [0, 1] as const) {
      for (const [stage, length] of [
        ['green', greens[group]],
        ['yellow', YELLOW_TIME],
        ['allRed', ALL_RED_TIME],
      ] as const) {
        if (p < length) {
          this.group = group;
          this.stage = stage;
          this.elapsed = p;
          return;
        }
        p -= length;
      }
    }
  }
}

/** Light plans for every signalised node of the city. */
export function buildSignalPlans(city: City): SignalPlan[] {
  const { graph } = city;
  const plans: SignalPlan[] = [];
  for (const node of graph.nodes) {
    if (!isSignalNode(graph, node.id)) continue;
    const incoming = node.inEdges.map((id) => at(graph.edges, id));
    const reference = incoming.find((e) => e.type === 'arterial') ?? at(incoming, 0);
    const refDir = endDirection(at(reference.laneCenterlines, 0));
    const groups: [number[], number[]] = [[], []];
    for (const e of incoming) {
      const dir = endDirection(at(e.laneCenterlines, 0));
      groups[Math.abs(dot(dir, refDir)) >= SAME_AXIS ? 0 : 1].push(e.id);
    }
    const crossIsArterial = groups[1].some((id) => at(graph.edges, id).type === 'arterial');
    const greens: [number, number] = crossIsArterial
      ? [EVEN_GREEN, EVEN_GREEN]
      : [MAIN_GREEN, SIDE_GREEN];
    // Green wave along the main street's axis: later green further along it.
    const along = Math.abs(refDir.x) >= Math.abs(refDir.y) ? node.pos.x : node.pos.y;
    plans.push({ node: node.id, pos: node.pos, groups, greens, offset: along / WAVE_SPEED });
  }
  return plans;
}

const planCache = new WeakMap<City, SignalPlan[]>();

export function signalPlansFor(city: City): SignalPlan[] {
  let plans = planCache.get(city);
  if (!plans) {
    plans = buildSignalPlans(city);
    planCache.set(city, plans);
  }
  return plans;
}
