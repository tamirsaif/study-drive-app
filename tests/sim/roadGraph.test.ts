import { describe, expect, it } from 'vitest';
import {
  angleDiff,
  at,
  distance,
  endDirection,
  headingOf,
  normalize,
  polylineLength,
  startDirection,
  sub,
} from '../../src/sim/geometry';
import {
  isStronglyConnected,
  roadGraphIsStronglyConnected,
} from '../../src/sim/roads/connectivity';
import { LANE_WIDTH, PROFILES } from '../../src/sim/roads/profiles';
import { cityFor, SEEDS } from './cities';

const DEG = Math.PI / 180;

describe('isStronglyConnected', () => {
  it('accepts a loop and rejects a one-way chain', () => {
    expect(isStronglyConnected(3, (i) => [(i + 1) % 3])).toBe(true);
    expect(isStronglyConnected(3, (i) => (i < 2 ? [i + 1] : []))).toBe(false);
  });
});

describe.each(SEEDS)('road graph (seed %s)', (seed) => {
  const city = cityFor(seed);
  const { nodes, edges, movements } = city.graph;

  it('is fully connected: every edge reaches every other edge without U-turns', () => {
    expect(roadGraphIsStronglyConnected(city.graph)).toBe(true);
  });

  it('has no dead ends', () => {
    for (const edge of edges) expect(edge.movements.length).toBeGreaterThan(0);
    for (const node of nodes) {
      expect(node.inEdges.length).toBeGreaterThan(0);
      expect(node.outEdges.length).toBeGreaterThan(0);
    }
    // No city street ends at a node with only itself and its twin.
    for (const node of nodes) {
      const streets = new Set(
        [...node.inEdges, ...node.outEdges].map((id) => {
          const e = at(edges, id);
          return Math.min(e.id, e.twin ?? e.id);
        }),
      );
      expect(streets.size).toBeGreaterThanOrEqual(2);
    }
  });

  it('never allows a U-turn', () => {
    for (const m of movements) expect(at(edges, m.fromEdge).twin).not.toBe(m.toEdge);
  });

  it('stores consistent edge data', () => {
    for (const edge of edges) {
      expect(edge.speedLimit).toBe(PROFILES[edge.type].speedLimit);
      expect(edge.laneCenterlines).toHaveLength(edge.lanes);
      expect(edge.laneOffsets).toHaveLength(edge.lanes);
      expect(edge.length).toBeGreaterThan(5);
      expect(edge.length).toBeCloseTo(polylineLength(at(edge.laneCenterlines, 0)), 6);
      if (edge.twin !== null) expect(at(edges, edge.twin).twin).toBe(edge.id);
      // Neighbouring lanes sit exactly one lane width apart.
      for (let i = 1; i < edge.lanes; i++) {
        const a = at(at(edge.laneCenterlines, i - 1), 0);
        const b = at(at(edge.laneCenterlines, i), 0);
        expect(distance(a, b)).toBeCloseTo(LANE_WIDTH, 6);
      }
    }
    expect(edges.filter((e) => e.type === 'highway').length).toBeGreaterThan(0);
    expect(edges.filter((e) => e.type === 'arterial').length).toBeGreaterThan(0);
  });

  it('joins every turn curve smoothly onto its lanes', () => {
    for (const m of movements) {
      const laneIn = at(at(edges, m.fromEdge).laneCenterlines, m.fromLane);
      const laneOut = at(at(edges, m.toEdge).laneCenterlines, m.toLane);
      const [p0, p1, p2, p3] = m.curve;
      expect(distance(p0, at(laneIn, laneIn.length - 1))).toBeLessThan(0.01);
      expect(distance(p3, at(laneOut, 0))).toBeLessThan(0.01);
      // The curve's tangent at each end matches the lane's direction.
      const startGap = angleDiff(
        headingOf(endDirection(laneIn)),
        headingOf(normalize(sub(p1, p0))),
      );
      const endGap = angleDiff(
        headingOf(startDirection(laneOut)),
        headingOf(normalize(sub(p3, p2))),
      );
      expect(Math.abs(startGap)).toBeLessThan(1 * DEG);
      expect(Math.abs(endGap)).toBeLessThan(1 * DEG);
      // No kinks along the sampled path.
      for (let k = 2; k < m.path.length; k++) {
        const a = headingOf(sub(at(m.path, k - 1), at(m.path, k - 2)));
        const b = headingOf(sub(at(m.path, k), at(m.path, k - 1)));
        expect(Math.abs(angleDiff(a, b))).toBeLessThan(25 * DEG);
      }
    }
  });

  it('gives a full crossroads one straight, one left and one right per incoming road', () => {
    const crossroads = nodes.filter(
      (n) => n.kind === 'intersection' && n.inEdges.length === 4 && n.outEdges.length === 4,
    );
    expect(crossroads.length).toBeGreaterThan(100);
    for (const node of crossroads) {
      for (const inId of node.inEdges) {
        const turns = movements.filter((m) => m.fromEdge === inId).map((m) => m.turn);
        expect(new Set(turns)).toEqual(new Set(['straight', 'left', 'right']));
        expect(turns.filter((t) => t !== 'straight')).toHaveLength(2);
      }
    }
  });

  it('has a highway ring with 4–6 interchanges on every side of the city', () => {
    expect(city.interchanges.length).toBeGreaterThanOrEqual(4);
    expect(city.interchanges.length).toBeLessThanOrEqual(6);
    expect(new Set(city.interchanges.map((i) => i.side)).size).toBe(4);
    const highway = edges.filter((e) => e.type === 'highway');
    const ramps = edges.filter((e) => e.type === 'ramp');
    expect(ramps).toHaveLength(city.interchanges.length * 4);
    expect(highway).toHaveLength(city.interchanges.length * 4);
    expect(highway.every((e) => e.speedLimit === 80 / 3.6)).toBe(true);
    // Each side of the highway is a closed one-way loop: follow straight-on movements.
    const startEdge = at(highway, 0);
    let current = startEdge;
    for (let step = 0; step < highway.length; step++) {
      const next = current.movements
        .map((id) => at(movements, id))
        .find((m) => at(edges, m.toEdge).type === 'highway');
      if (!next) throw new Error('highway loop is broken');
      current = at(edges, next.toEdge);
      if (current.id === startEdge.id) break;
    }
    expect(current.id).toBe(startEdge.id);
  });

  it('marks only ramps that cross the highway as elevated', () => {
    const elevated = edges.filter((e) => e.elevated);
    expect(elevated.every((e) => e.type === 'ramp')).toBe(true);
    expect(elevated).toHaveLength(city.interchanges.length * 2);
  });
});
