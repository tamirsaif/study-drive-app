import { describe, expect, it } from 'vitest';
import { angleDiff, at, distance } from '../../../src/sim/geometry';
import { TrackTable } from '../../../src/sim/traffic/tracks';
import { cityFor } from '../cities';

const city = cityFor(7);
const table = new TrackTable(city);

describe('tracks', () => {
  it('has one track per lane and one per turn, linked in driving order', () => {
    const lanes = city.graph.edges.reduce((n, e) => n + e.lanes, 0);
    expect(table.tracks.length).toBe(lanes + city.graph.movements.length);
    for (const m of city.graph.movements) {
      const lane = table.get(table.laneTrack(m.fromEdge, m.fromLane));
      expect(lane.movements).toContain(m.id);
      const turn = table.get(table.movementTrack(m.id));
      expect(turn.nextLane).toBe(table.laneTrack(m.toEdge, m.toLane));
    }
  });

  it('joins up: a lane ends where its turns begin, and a turn ends where the next lane begins', () => {
    for (const m of city.graph.movements.slice(0, 600)) {
      const lane = table.laneTrack(m.fromEdge, m.fromLane);
      const turn = table.movementTrack(m.id);
      const laneEnd = table.pose(lane, table.get(lane).length, m.fromLane).pos;
      expect(distance(laneEnd, table.pose(turn, 0, 0).pos)).toBeLessThan(0.5);
      const next = table.get(turn).nextLane;
      const turnEnd = table.pose(turn, table.get(turn).length, 0).pos;
      expect(distance(turnEnd, table.pose(next, 0, m.toLane).pos)).toBeLessThan(0.5);
    }
  });

  it('gives rough positions within a couple of meters of the exact ones', () => {
    for (const t of table.tracks.slice(0, 800)) {
      for (const share of [0, 0.3, 0.77, 1]) {
        const u = t.length * share;
        const exact = table.pose(t.id, u, t.lane).pos;
        expect(distance(table.approxPos(t.id, u), exact)).toBeLessThan(2.5);
      }
    }
  });

  it('eases across while changing lanes, ending exactly in the new lane', () => {
    const edge = city.graph.edges.find((e) => e.lanes === 2)!;
    const a = table.laneTrack(edge.id, 0);
    const end = table.pose(a, edge.length, 1).pos;
    const laneEnd = at(at(edge.laneCenterlines, 1), at(edge.laneCenterlines, 1).length - 1);
    expect(distance(end, laneEnd)).toBeLessThan(0.5);
    const start = table.pose(a, 0, 1).pos;
    expect(distance(start, at(at(edge.laneCenterlines, 0), 0))).toBeLessThan(0.5);
  });

  it('turns cars smoothly through a corner, front wheels steering into it', () => {
    const turns = city.graph.movements.filter((m) => m.turn !== 'straight').slice(0, 40);
    for (const m of turns) {
      const id = table.movementTrack(m.id);
      let last = table.pose(id, -3, m.toLane);
      for (let u = -2.5; u <= table.get(id).length + 3; u += 0.5) {
        const pose = table.pose(id, u, m.toLane);
        // No sudden jumps in the body's direction, even where curve pieces meet.
        expect(Math.abs(angleDiff(last.heading, pose.heading))).toBeLessThan(0.12);
        last = pose;
      }
      // Halfway round, the front wheels point into the turn.
      const middle = table.pose(id, table.get(id).length / 2, m.toLane);
      expect(Math.sign(middle.steer)).toBe(m.turn === 'left' ? 1 : -1);
    }
  });

  it('tilts cars nose-down on the way down a flyover ramp', () => {
    const ramp = city.graph.edges.find((e) => e.type === 'ramp' && e.elevated)!;
    const id = table.laneTrack(ramp.id, 0);
    expect(table.pose(id, ramp.flatStart + 20, 0).pitch).toBeGreaterThan(0.02);
    expect(table.pose(id, ramp.length - ramp.flatEnd - 20, 0).pitch).toBeLessThan(-0.02);
  });
});
