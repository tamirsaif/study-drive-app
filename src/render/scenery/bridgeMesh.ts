import { spanHeight, type BridgeSpan } from '../../sim/city/scenery/spans';
import { SEABED, surfaceAt, type Terrain } from '../../sim/city/scenery/terrain';
import { add, pointAlong, rightOf, scale, type Vec2 } from '../../sim/geometry';
import type { SolidBuilder } from './solidBuilder';
import { COLORS } from './terrainMesh';

/**
 * Bridges. The road surface itself is drawn with all the other roads; this adds what
 * makes a stretch of road a bridge: a deck edge, crash barriers, and pillars down into
 * the water. The Skyline Bridge also gets two tall towers with cables, lit with thin
 * lines of light.
 */

/** The deck sticks out this far past the road on each side (room for lamp posts). */
const LEDGE = 1.3;
const DECK_DEPTH = 1.3;
const BARRIER_HEIGHT = 0.95;
const PILLAR_SPACING = 30;
/** The skyline bridge's towers: height above the deck, and how far out the legs stand. */
const TOWER_HEIGHT = 42;
const TOWER_LEG = 2.4;
const CABLES_PER_SIDE = 7;
const CABLE_SPACING = 11;

export function addBridges(
  solid: SolidBuilder,
  glow: SolidBuilder,
  spans: readonly BridgeSpan[],
  terrain: Terrain,
): void {
  for (const span of spans) {
    addDeck(solid, span, terrain);
    if (span.kind === 'skyline') addTowers(solid, glow, span, terrain);
  }
}

/** Deck edges, barriers and pillars for one span. */
function addDeck(solid: SolidBuilder, span: BridgeSpan, terrain: Terrain): void {
  const top = (d: number): number => spanHeight(span, d) + 0.02;
  const half = span.halfWidth;
  const edge = half + LEDGE;
  for (const side of [-1, 1]) {
    // The ledge beside the road, the deck's outer face, and the barrier on top.
    solid.ribbon(span.line, side * half, side * edge, top, COLORS.concrete);
    solid.wall(span.line, side * edge, (d) => top(d) - DECK_DEPTH, top, COLORS.dark);
    solid.rail(
      span.line,
      side * (half + 0.35),
      0.4,
      top,
      (d) => top(d) + BARRIER_HEIGHT,
      COLORS.concrete,
    );
  }
  // The underside, so the deck isn't paper-thin seen from the river bank.
  solid.ribbon(span.line, -edge, edge, (d) => top(d) - DECK_DEPTH, COLORS.dark);

  for (let d = PILLAR_SPACING / 2; d < span.length; d += PILLAR_SPACING) {
    const { pos, dir } = pointAlong(span.line, d);
    const under = top(d) - DECK_DEPTH;
    const onLand = surfaceAt(terrain, pos) === 'land';
    // Over land a raised deck stands on shorter pillars; a flat one sits on the ground.
    if (onLand && under < 1) continue;
    const foot = onLand ? 0 : SEABED;
    for (const side of half > 8 ? [-0.55, 0.55] : [0]) {
      const centre = add(pos, scale(rightOf(dir), side * half));
      solid.box(
        centre,
        foot,
        under,
        1.6,
        half > 8 ? 2.2 : half * 1.1,
        Math.atan2(dir.y, dir.x),
        COLORS.concrete,
      );
    }
  }
}

/**
 * Two H-shaped towers over the water, each holding a fan of cables down to the deck.
 * The road passes between the legs, so they frame the skyline as you drive in.
 */
function addTowers(
  solid: SolidBuilder,
  glow: SolidBuilder,
  span: BridgeSpan,
  terrain: Terrain,
): void {
  const wet = overWater(span, terrain);
  if (!wet) return;
  const out = span.halfWidth + LEDGE + TOWER_LEG / 2 + 0.2;
  for (const share of [0.3, 0.7]) {
    const d = wet.from + (wet.to - wet.from) * share;
    const { pos, dir } = pointAlong(span.line, d);
    const heading = Math.atan2(dir.y, dir.x);
    const deck = spanHeight(span, d);
    const crown = deck + TOWER_HEIGHT;
    const legs = [-1, 1].map((side) => add(pos, scale(rightOf(dir), side * out)));
    for (const leg of legs) {
      solid.box(leg, SEABED, crown, TOWER_LEG, TOWER_LEG, heading, COLORS.concrete);
      // A line of light up the inner face of each leg, toward the road.
      const inner = add(leg, scale(sub2(pos, leg), (TOWER_LEG / 2 + 0.06) / out));
      glow.box(inner, deck + 2, crown - 1, 0.25, 0.12, heading, '#47e0ff');
    }
    // Cross beams: one under the deck, one near the top with a glowing band.
    solid.box(
      pos,
      deck - DECK_DEPTH - 1.6,
      deck - DECK_DEPTH,
      TOWER_LEG,
      out * 2,
      heading,
      COLORS.concrete,
    );
    solid.box(pos, crown - 6, crown - 3.5, TOWER_LEG, out * 2, heading, COLORS.concrete);
    glow.box(pos, crown - 3.5, crown - 3.2, TOWER_LEG + 0.2, out * 2 + 0.2, heading, '#ff4fc8');

    // Cables fan out from high on each leg to the deck edge, both ways along the bridge.
    for (const leg of legs) {
      for (let k = 1; k <= CABLES_PER_SIDE; k++) {
        for (const way of [-1, 1]) {
          const at = d + way * k * CABLE_SPACING;
          if (at < 4 || at > span.length - 4) continue;
          const anchor = pointAlong(span.line, at);
          const foot = add(anchor.pos, scale(sub2(leg, pos), (span.halfWidth + LEDGE - 0.2) / out));
          const high = crown - 7 - (CABLES_PER_SIDE - k) * 3.2;
          solid.beam(leg, high, foot, spanHeight(span, at) + 0.6, 0.22, '#c9cdd6');
        }
      }
    }
  }
  // A thin line of light along both edges of the deck, the length of the bridge.
  for (const side of [-1, 1]) {
    const x = side * (span.halfWidth + LEDGE + 0.03);
    glow.wall(
      span.line,
      x,
      (s) => spanHeight(span, s) - 0.45,
      (s) => spanHeight(span, s) - 0.2,
      '#47e0ff',
    );
  }
}

/** The stretch of a span that is over water, as distances along it. */
function overWater(span: BridgeSpan, terrain: Terrain): { from: number; to: number } | null {
  let from: number | null = null;
  let to = 0;
  for (let d = 0; d <= span.length; d += 2) {
    if (surfaceAt(terrain, pointAlong(span.line, d).pos) === 'land') continue;
    from ??= d;
    to = d;
  }
  return from === null ? null : { from, to };
}

const sub2 = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
