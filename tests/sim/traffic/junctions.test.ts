import { describe, expect, it } from 'vitest';
import { at } from '../../../src/sim/geometry';
import { buildJunctions, isSignalNode } from '../../../src/sim/traffic/junctions';
import { cityFor } from '../cities';

const city = cityFor(7);
const { graph } = city;
const table = buildJunctions(city);

describe('junctions', () => {
  it('lists conflicts both ways, only between turns through the same node', () => {
    for (const m of graph.movements) {
      for (const c of at(table.crosses, m.id)) {
        expect(at(table.crosses, c)).toContain(m.id);
        expect(at(graph.movements, c).node).toBe(m.node);
      }
      for (const c of at(table.merges, m.id)) {
        expect(at(table.merges, c)).toContain(m.id);
        const other = at(graph.movements, c);
        expect([other.toEdge, other.toLane]).toEqual([m.toEdge, m.toLane]);
      }
    }
  });

  it('never makes turns from the same lane conflict (cars there just follow each other)', () => {
    for (const m of graph.movements) {
      for (const c of [...at(table.crosses, m.id), ...at(table.merges, m.id)]) {
        const other = at(graph.movements, c);
        expect(other.fromEdge === m.fromEdge && other.fromLane === m.fromLane).toBe(false);
      }
    }
  });

  it('has a left turn cross oncoming straight traffic at four-way crossings', () => {
    let checked = 0;
    for (const node of graph.nodes) {
      if (!isSignalNode(graph, node.id)) continue;
      const here = graph.movements.filter((m) => m.node === node.id);
      for (const left of here.filter((m) => m.turn === 'left')) {
        const from = at(graph.edges, left.fromEdge);
        // Oncoming: straight through from the edge that leaves where we arrive from.
        const oncoming = here.filter(
          (m) => m.turn === 'straight' && m.toEdge === from.twin && m.fromEdge !== left.fromEdge,
        );
        for (const o of oncoming) {
          expect(at(table.crosses, left.id)).toContain(o.id);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('puts lights at four-way arterial crossings and leaves bends free', () => {
    for (const node of graph.nodes) {
      const control = at(table.control, node.id);
      if (control === 'signal') expect(node.kind).toBe('intersection');
      if (node.kind === 'bend') expect(control).toBe('free');
    }
    expect(table.control.filter((c) => c === 'signal').length).toBeGreaterThan(40);
    expect(table.control.filter((c) => c === 'yield').length).toBeGreaterThan(40);
  });

  it('gives main roads priority over side streets, and straight over turning', () => {
    const priority = (type: string, turn: string): number[] =>
      graph.movements
        .filter((m) => at(graph.edges, m.fromEdge).type === type && m.turn === turn)
        .map((m) => table.priority[m.id] ?? 0);
    // Any arterial turn goes before any local street movement.
    expect(Math.min(...priority('arterial', 'left'))).toBeGreaterThan(
      Math.max(...priority('local', 'straight')),
    );
    expect(Math.min(...priority('local', 'straight'))).toBeGreaterThan(
      Math.max(...priority('local', 'right')),
    );
  });
});
