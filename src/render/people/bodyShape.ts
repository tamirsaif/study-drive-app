import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * The shape of a person, built in code from smooth rings (like a lathe), standing in
 * a relaxed rest pose: feet at y = 0, facing −z, their right hand toward +x, about
 * 1.77 m tall. One shape serves everyone; the shader (peopleMaterial.ts) poses the
 * limbs for walking, sets each person's build, and colours their clothes.
 *
 * Every corner carries three numbers (the `aPart` attribute):
 *   part   — which body part it moves with (see PART),
 *   region — what it's made of, to pick its colour (see REGION),
 *   piece  — an optional extra that only some people have (see PIECE): long hair, a
 *            cap, a skirt, a backpack... The shader folds away the pieces someone
 *            doesn't have, so there's no need for a separate shape per outfit.
 *
 * Two levels of detail: 'near' (about 1,750 triangles) for people close to the
 * camera, and 'far' (about 300, with the smallest extras left out) for the rest.
 */

export const PART = {
  torso: 0,
  head: 1,
  thighL: 2,
  shinL: 3,
  footL: 4,
  thighR: 5,
  shinR: 6,
  footR: 7,
  upperArmL: 8,
  forearmL: 9,
  upperArmR: 10,
  forearmR: 11,
} as const;

export const REGION = {
  skin: 0,
  /** Torso: the top above the waistband, trousers or skirt below. */
  torso: 1,
  /** Arms: sleeve or bare skin, depending on the top. */
  arm: 2,
  /** Legs: trousers, shorts or bare legs, depending on the bottoms. */
  leg: 3,
  shoe: 4,
  hair: 5,
  bag: 6,
  canopy: 7,
  dark: 8,
  hat: 9,
  /** A skirt, or the long hem of a coat. */
  hem: 10,
} as const;

export const PIECE = {
  always: 0,
  hairCap: 1,
  longHair: 2,
  ponytail: 3,
  cap: 4,
  hem: 5,
  backpack: 6,
  bag: 7,
  umbrella: 8,
  beanie: 9,
} as const;

/** Joints the shader bends round (m, rest pose). x is for the right side; left is −x. */
export const JOINTS = {
  hip: new THREE.Vector3(0.095, 0.92, 0),
  knee: new THREE.Vector3(0.095, 0.51, 0),
  ankle: new THREE.Vector3(0.095, 0.085, 0),
  shoulder: new THREE.Vector3(0.185, 1.415, 0),
  elbow: new THREE.Vector3(0.215, 1.14, 0),
} as const;

/** How the right arm holds an umbrella: shoulder and elbow bent forward (radians). */
export const UMBRELLA_POSE = { shoulder: 0.3, elbow: 1.45 } as const;

export type Detail = 'near' | 'far';

/** One ring: centre, half-widths, and (rings round the head) a higher front edge. */
interface Ring {
  x?: number;
  y: number;
  z?: number;
  rx: number;
  rz: number;
  /** y at the front (−z) of the ring, if it slopes; the back stays at `y`. */
  front?: number;
}

interface Tag {
  part: number;
  region: number;
  piece?: number;
}

interface LoftOptions {
  segments: number;
  capStart?: boolean;
  capEnd?: boolean;
}

/** A smooth tube through horizontal rings, bottom to top (or any order along y). */
function loftY(
  rings: Ring[],
  { segments, capStart = false, capEnd = false }: LoftOptions,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  for (const r of rings) {
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      const s = Math.sin(a);
      const frontness = (1 - s) / 2;
      const y = r.front === undefined ? r.y : r.y + (r.front - r.y) * frontness;
      positions.push((r.x ?? 0) + Math.cos(a) * r.rx, y, (r.z ?? 0) + s * r.rz);
    }
  }
  return tube(positions, index, rings.length, segments, capStart, capEnd, (i) => {
    const r = rings[i] as Ring;
    return [r.x ?? 0, r.front === undefined ? r.y : (r.y + r.front) / 2, r.z ?? 0];
  });
}

/** A smooth tube through rings standing across the z axis (for shoes and brims). */
function loftZ(
  rings: Array<{ x: number; y: number; z: number; rx: number; ry: number }>,
  { segments, capStart = false, capEnd = false }: LoftOptions,
): THREE.BufferGeometry {
  const positions: number[] = [];
  for (const r of rings) {
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      positions.push(r.x + Math.cos(a) * r.rx, r.y + Math.sin(a) * r.ry, r.z);
    }
  }
  return tube(positions, [], rings.length, segments, capStart, capEnd, (i) => {
    const r = rings[i] as (typeof rings)[number];
    return [r.x, r.y, r.z];
  });
}

/** Joins rings of points into a tube, optionally closing the ends with a fan. */
function tube(
  positions: number[],
  index: number[],
  ringCount: number,
  segments: number,
  capStart: boolean,
  capEnd: boolean,
  centre: (ring: number) => [number, number, number],
): THREE.BufferGeometry {
  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * segments + j;
      const b = i * segments + ((j + 1) % segments);
      const c = a + segments;
      const d = b + segments;
      index.push(a, c, b, b, c, d);
    }
  }
  const cap = (ring: number, flip: boolean): void => {
    const centreIndex = positions.length / 3;
    positions.push(...centre(ring));
    for (let j = 0; j < segments; j++) {
      const a = ring * segments + j;
      const b = ring * segments + ((j + 1) % segments);
      if (flip) index.push(centreIndex, b, a);
      else index.push(centreIndex, a, b);
    }
  };
  if (capStart) cap(0, false);
  if (capEnd) cap(ringCount - 1, true);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  return geometry;
}

/** Labels every corner of a shape with its part, region and piece. */
function tag(
  geometry: THREE.BufferGeometry,
  { part, region, piece = PIECE.always }: Tag,
): THREE.BufferGeometry {
  // Outward normals come from the winding; rings are ordered so the faces point out.
  geometry.computeVertexNormals();
  const n = geometry.getAttribute('position').count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) data.set([part, region, piece], i * 3);
  geometry.setAttribute('aPart', new THREE.BufferAttribute(data, 3));
  return geometry;
}

/** Keeps every ring when near, only the listed ones when far. */
function pick<T>(rings: T[], far: number[], detail: Detail): T[] {
  return detail === 'near' ? rings : far.map((i) => rings[i] as T);
}

/** Mirrors rings to the left (−x) side of the body. */
function mirror(rings: Ring[]): Ring[] {
  return rings.map((r) => ({ ...r, x: -(r.x ?? 0) }));
}

export function buildBodyShape(detail: Detail): THREE.BufferGeometry {
  const near = detail === 'near';
  const seg = (n: number, f: number): number => (near ? n : f);
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, t: Tag): void => {
    parts.push(tag(g, t));
  };

  // Torso, crotch to the base of the neck. A little chest forward, seat back.
  const torso: Ring[] = [
    { y: 0.84, z: 0.005, rx: 0.12, rz: 0.09 },
    { y: 0.93, z: 0.015, rx: 0.165, rz: 0.115 },
    { y: 1.02, z: 0.005, rx: 0.155, rz: 0.105 },
    { y: 1.1, z: 0, rx: 0.145, rz: 0.1 },
    { y: 1.2, z: -0.008, rx: 0.158, rz: 0.11 },
    { y: 1.3, z: -0.012, rx: 0.172, rz: 0.118 },
    { y: 1.38, z: -0.005, rx: 0.188, rz: 0.112 },
    { y: 1.43, z: 0, rx: 0.165, rz: 0.092 },
    { y: 1.465, z: 0.005, rx: 0.075, rz: 0.06 },
  ];
  add(loftY(pick(torso, [1, 4, 6, 8], detail), { segments: seg(12, 6), capEnd: true }), {
    part: PART.torso,
    region: REGION.torso,
  });

  // Neck.
  if (near) {
    add(
      loftY(
        [
          { y: 1.44, z: 0.005, rx: 0.052, rz: 0.055 },
          { y: 1.575, z: 0.005, rx: 0.047, rz: 0.05 },
        ],
        { segments: 8 },
      ),
      { part: PART.head, region: REGION.skin },
    );
  }

  // Head: a slightly long oval with a narrower jaw and chin, face toward −z.
  const head: Ring[] = [
    { y: 1.545, z: -0.045, rx: 0.03, rz: 0.025 },
    { y: 1.568, z: -0.028, rx: 0.062, rz: 0.058 },
    { y: 1.605, z: -0.01, rx: 0.075, rz: 0.086 },
    { y: 1.648, z: 0, rx: 0.08, rz: 0.096 },
    { y: 1.69, z: 0.004, rx: 0.081, rz: 0.097 },
    { y: 1.73, z: 0.008, rx: 0.071, rz: 0.083 },
    { y: 1.762, z: 0.01, rx: 0.046, rz: 0.054 },
    { y: 1.776, z: 0.01, rx: 0.012, rz: 0.012 },
  ];
  add(
    loftY(pick(head, [1, 3, 6], detail), { segments: seg(12, 5), capStart: true, capEnd: true }),
    {
      part: PART.head,
      region: REGION.skin,
    },
  );
  if (near) {
    // A nose, so faces have a profile.
    add(
      loftY(
        [
          { y: 1.612, z: -0.094, rx: 0.014, rz: 0.012 },
          { y: 1.632, z: -0.098, rx: 0.011, rz: 0.012 },
          { y: 1.658, z: -0.093, rx: 0.007, rz: 0.006 },
        ],
        { segments: 5, capStart: true, capEnd: true },
      ),
      { part: PART.head, region: REGION.skin },
    );
  }

  // Hair: a cap over the top and back of the head, its front edge at the hairline.
  const hairCap: Ring[] = [
    { y: 1.6, front: 1.712, z: 0.012, rx: 0.087, rz: 0.103 },
    { y: 1.7, front: 1.748, z: 0.01, rx: 0.087, rz: 0.1 },
    { y: 1.758, front: 1.772, z: 0.01, rx: 0.066, rz: 0.076 },
    { y: 1.788, z: 0.01, rx: 0.02, rz: 0.02 },
  ];
  add(loftY(pick(hairCap, [0, 2], detail), { segments: seg(12, 6), capEnd: true }), {
    part: PART.head,
    region: REGION.hair,
    piece: PIECE.hairCap,
  });
  // Long hair falling behind the neck to the shoulders.
  add(
    loftY(
      pick(
        [
          { y: 1.4, z: 0.058, rx: 0.1, rz: 0.04 },
          { y: 1.5, z: 0.066, rx: 0.098, rz: 0.048 },
          { y: 1.6, z: 0.05, rx: 0.09, rz: 0.06 },
          { y: 1.68, z: 0.03, rx: 0.088, rz: 0.08 },
        ],
        [0, 3],
        detail,
      ),
      { segments: seg(10, 5), capStart: true },
    ),
    { part: PART.head, region: REGION.hair, piece: PIECE.longHair },
  );
  // A ponytail (too small to see from afar).
  if (near) {
    add(
      loftY(
        pick(
          [
            { y: 1.5, z: 0.128, rx: 0.018, rz: 0.018 },
            { y: 1.6, z: 0.125, rx: 0.03, rz: 0.03 },
            { y: 1.69, z: 0.098, rx: 0.026, rz: 0.026 },
          ],
          [0, 2],
          detail,
        ),
        { segments: seg(6, 4), capStart: true, capEnd: true },
      ),
      { part: PART.head, region: REGION.hair, piece: PIECE.ponytail },
    );
  }
  // A baseball cap: crown and a brim at the front.
  add(
    loftY(
      pick(
        [
          { y: 1.692, z: 0.008, rx: 0.091, rz: 0.106 },
          { y: 1.755, z: 0.008, rx: 0.08, rz: 0.092 },
          { y: 1.79, z: 0.008, rx: 0.035, rz: 0.04 },
        ],
        [0, 2],
        detail,
      ),
      { segments: seg(12, 6), capEnd: true },
    ),
    { part: PART.head, region: REGION.hat, piece: PIECE.cap },
  );
  if (near) {
    add(
      loftY(
        [
          { y: 1.693, z: -0.125, rx: 0.075, rz: 0.055 },
          { y: 1.703, z: -0.125, rx: 0.075, rz: 0.055 },
        ],
        { segments: 10, capStart: true, capEnd: true },
      ),
      { part: PART.head, region: REGION.hat, piece: PIECE.cap },
    );
  }
  // A knitted beanie.
  add(
    loftY(
      pick(
        [
          { y: 1.655, front: 1.7, z: 0.01, rx: 0.091, rz: 0.106 },
          { y: 1.74, z: 0.01, rx: 0.088, rz: 0.1 },
          { y: 1.79, z: 0.012, rx: 0.065, rz: 0.075 },
          { y: 1.81, z: 0.012, rx: 0.02, rz: 0.02 },
        ],
        [0, 2],
        detail,
      ),
      { segments: seg(12, 6), capEnd: true },
    ),
    { part: PART.head, region: REGION.hat, piece: PIECE.beanie },
  );

  // Arms, hanging a little out from the body. Built for the right side, then mirrored.
  const upperArm: Ring[] = [
    { x: 0.172, y: 1.46, rx: 0.048, rz: 0.05 },
    { x: 0.19, y: 1.4, rx: 0.053, rz: 0.053 },
    { x: 0.204, y: 1.28, rx: 0.046, rz: 0.046 },
    { x: 0.213, y: 1.15, rx: 0.038, rz: 0.039 },
  ];
  const forearm: Ring[] = [
    { x: 0.214, y: 1.16, rx: 0.038, rz: 0.039 },
    { x: 0.216, y: 1.05, rx: 0.037, rz: 0.036 },
    { x: 0.222, y: 0.93, rx: 0.027, rz: 0.028 },
    { x: 0.224, y: 0.885, rx: 0.025, rz: 0.026 },
  ];
  const hand: Ring[] = [
    { x: 0.224, y: 0.9, rx: 0.02, rz: 0.03 },
    { x: 0.226, y: 0.84, rx: 0.016, rz: 0.038 },
    { x: 0.226, y: 0.79, rx: 0.011, rz: 0.026 },
  ];
  for (const side of [1, -1]) {
    const flip = (rings: Ring[]): Ring[] => (side > 0 ? rings : mirror(rings));
    add(loftY(flip(pick(upperArm, [0, 3], detail)), { segments: seg(8, 4), capStart: near }), {
      part: side > 0 ? PART.upperArmR : PART.upperArmL,
      region: REGION.arm,
    });
    add(loftY(flip(pick(forearm, [0, 3], detail)), { segments: seg(8, 4) }), {
      part: side > 0 ? PART.forearmR : PART.forearmL,
      region: REGION.arm,
    });
    if (near) {
      add(loftY(flip(hand), { segments: 6, capEnd: true }), {
        part: side > 0 ? PART.forearmR : PART.forearmL,
        region: REGION.skin,
      });
    }
  }

  // Legs and shoes.
  const thigh: Ring[] = [
    { x: 0.092, y: 0.97, rx: 0.084, rz: 0.084 },
    { x: 0.095, y: 0.88, rx: 0.086, rz: 0.09 },
    { x: 0.095, y: 0.74, rx: 0.07, rz: 0.075 },
    { x: 0.095, y: 0.6, rx: 0.056, rz: 0.06 },
    { x: 0.095, y: 0.5, rx: 0.05, rz: 0.053 },
  ];
  const shin: Ring[] = [
    { x: 0.095, y: 0.53, rx: 0.05, rz: 0.053 },
    { x: 0.095, y: 0.42, z: 0.01, rx: 0.052, rz: 0.056 },
    { x: 0.095, y: 0.26, z: 0.004, rx: 0.039, rz: 0.04 },
    { x: 0.095, y: 0.12, rx: 0.031, rz: 0.032 },
    { x: 0.095, y: 0.07, rx: 0.03, rz: 0.031 },
  ];
  const shoe = [
    { x: 0.095, y: 0.045, z: 0.058, rx: 0.032, ry: 0.03 },
    { x: 0.095, y: 0.05, z: 0.035, rx: 0.045, ry: 0.045 },
    { x: 0.095, y: 0.04, z: -0.05, rx: 0.049, ry: 0.04 },
    { x: 0.095, y: 0.033, z: -0.13, rx: 0.046, ry: 0.033 },
    { x: 0.095, y: 0.024, z: -0.19, rx: 0.035, ry: 0.022 },
  ];
  for (const side of [1, -1]) {
    const flip = (rings: Ring[]): Ring[] => (side > 0 ? rings : mirror(rings));
    add(loftY(flip(pick(thigh, [0, 4], detail)), { segments: seg(9, 4) }), {
      part: side > 0 ? PART.thighR : PART.thighL,
      region: REGION.leg,
    });
    add(loftY(flip(pick(shin, [0, 4], detail)), { segments: seg(9, 4) }), {
      part: side > 0 ? PART.shinR : PART.shinL,
      region: REGION.leg,
    });
    // Rings run heel to toe (toward −z), which makes the faces point outward.
    const shoeRings = pick(shoe, [1, 4], detail).map((r) => ({ ...r, x: r.x * side }));
    add(loftZ(shoeRings, { segments: seg(8, 4), capStart: true, capEnd: true }), {
      part: side > 0 ? PART.footR : PART.footL,
      region: REGION.shoe,
    });
  }

  // A skirt or the long hem of a coat, flaring a little so the legs can swing inside.
  add(
    loftY(
      pick(
        [
          { y: 0.6, z: 0.01, rx: 0.225, rz: 0.19 },
          { y: 0.8, z: 0.012, rx: 0.2, rz: 0.16 },
          { y: 0.95, z: 0.012, rx: 0.172, rz: 0.125 },
          { y: 1.04, z: 0.005, rx: 0.158, rz: 0.108 },
        ],
        [0, 3],
        detail,
      ),
      { segments: seg(12, 6) },
    ),
    { part: PART.torso, region: REGION.hem, piece: PIECE.hem },
  );

  // A backpack, and a small bag on the right hip.
  add(
    loftY(
      [
        { y: 1.04, z: 0.18, rx: 0.13, rz: 0.06 },
        { y: 1.4, z: 0.17, rx: 0.13, rz: 0.06 },
      ],
      { segments: seg(8, 4), capStart: true, capEnd: true },
    ),
    { part: PART.torso, region: REGION.bag, piece: PIECE.backpack },
  );
  if (near) {
    add(
      loftY(
        [
          { x: 0.205, y: 0.9, z: 0.01, rx: 0.028, rz: 0.11 },
          { x: 0.205, y: 1.08, z: 0.01, rx: 0.028, rz: 0.11 },
        ],
        { segments: 6, capStart: true, capEnd: true },
      ),
      { part: PART.torso, region: REGION.bag, piece: PIECE.bag },
    );
  }

  parts.push(...umbrella(detail));

  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Could not build the body shape');
  return merged;
}

/**
 * An umbrella held up in the right hand. Built where it is when the arm holds it
 * (UMBRELLA_POSE), then turned back into the arm's rest pose, so the shader's
 * ordinary arm bending puts it above the head.
 */
function umbrella(detail: Detail): THREE.BufferGeometry[] {
  const near = detail === 'near';
  const pose = new THREE.Matrix4();
  const shoulder = JOINTS.shoulder;
  const elbow = JOINTS.elbow;
  // Posed point = Rs(Re(p − elbow) + elbow − shoulder) + shoulder; build the inverse.
  const rs = new THREE.Matrix4().makeRotationX(-UMBRELLA_POSE.shoulder);
  const re = new THREE.Matrix4().makeRotationX(-UMBRELLA_POSE.elbow);
  pose
    .makeTranslation(elbow.x, elbow.y, elbow.z)
    .multiply(re)
    .multiply(
      new THREE.Matrix4().makeTranslation(
        -elbow.x + shoulder.x,
        -elbow.y + shoulder.y,
        -elbow.z + shoulder.z,
      ),
    )
    .multiply(rs)
    .multiply(new THREE.Matrix4().makeTranslation(-shoulder.x, -shoulder.y, -shoulder.z));

  // Where the hand ends up in the held pose.
  const hand = new THREE.Vector3(0.225, 0.85, 0)
    .sub(elbow)
    .applyAxisAngle(new THREE.Vector3(1, 0, 0), UMBRELLA_POSE.elbow)
    .add(elbow)
    .sub(shoulder)
    .applyAxisAngle(new THREE.Vector3(1, 0, 0), UMBRELLA_POSE.shoulder)
    .add(shoulder);
  const topY = 2.06;
  const top = { x: 0.05, z: hand.z * 0.5 };
  const shapes: THREE.BufferGeometry[] = [];
  const canopy = loftY(
    near
      ? [
          { x: top.x, y: 1.92, z: top.z, rx: 0.52, rz: 0.52 },
          { x: top.x, y: 2.0, z: top.z, rx: 0.36, rz: 0.36 },
          { x: top.x, y: topY, z: top.z, rx: 0.05, rz: 0.05 },
        ]
      : [
          { x: top.x, y: 1.92, z: top.z, rx: 0.52, rz: 0.52 },
          { x: top.x, y: topY, z: top.z, rx: 0.05, rz: 0.05 },
        ],
    { segments: near ? 12 : 6, capStart: true, capEnd: true },
  );
  shapes.push(tag(canopy, { part: PART.forearmR, region: REGION.canopy, piece: PIECE.umbrella }));
  if (near) {
    const shaft = loftY(
      [
        { x: hand.x, y: hand.y - 0.05, z: hand.z, rx: 0.008, rz: 0.008 },
        { x: top.x, y: topY + 0.03, z: top.z, rx: 0.006, rz: 0.006 },
      ],
      { segments: 4 },
    );
    shapes.push(tag(shaft, { part: PART.forearmR, region: REGION.dark, piece: PIECE.umbrella }));
  }
  // Back from the held pose into the arm's rest pose.
  for (const g of shapes) {
    g.applyMatrix4(pose);
    g.computeVertexNormals();
  }
  return shapes;
}
