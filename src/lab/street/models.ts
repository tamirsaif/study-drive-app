/**
 * The street lab's 3D models, shared by the asset build script (which shapes them and
 * saves them as .glb files) and the layout (which needs their sizes to place them).
 * Pure data: no imports, so Node scripts and tests can use it directly.
 *
 * Every model sits on the ground (y = 0). Buildings have their origin at the middle
 * of their front edge with the front facing +z, so they're easy to line up along a
 * street. Sizes are meters.
 */

export interface BuildingSpec {
  name: string;
  width: number;
  depth: number;
  height: number;
  /** How often the layout picks it (relative). */
  weight: number;
}

export const BUILDINGS: readonly BuildingSpec[] = [
  { name: 'slab', width: 24, depth: 22, height: 54, weight: 3 },
  { name: 'stepped', width: 26, depth: 26, height: 88, weight: 2 },
  { name: 'midrise', width: 20, depth: 18, height: 26, weight: 3 },
  { name: 'curtain', width: 22, depth: 22, height: 110, weight: 1.5 },
  { name: 'shops', width: 18, depth: 14, height: 9, weight: 1.5 },
];

/** Street furniture and cars. Origins at ground level, front facing +z. */
export const PROPS = ['lamp', 'bench', 'acUnit', 'barrier', 'bollard', 'sedan', 'van'] as const;
export type PropName = (typeof PROPS)[number];

/** Material names the lab looks for on loaded models to give them special shaders. */
export const MATERIALS = {
  facade: 'facade',
  curtain: 'curtain',
  shopGlass: 'shopGlass',
  metal: 'metal',
  concrete: 'concrete',
  lampGlow: 'lampGlow',
  carPaint: 'carPaint',
  carGlass: 'carGlass',
  headlight: 'headlight',
  taillight: 'taillight',
} as const;

/** Where the lamp's light comes from, in lamp coordinates (it overhangs the road at +z). */
export const LAMP_HEAD = { y: 8.6, z: 2.4 } as const;
