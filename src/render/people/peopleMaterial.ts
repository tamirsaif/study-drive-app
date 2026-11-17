import * as THREE from 'three';
import { JOINTS, PART, PIECE, REGION, UMBRELLA_POSE } from './bodyShape';

/**
 * The material for every person: the ordinary cheap matte material, plus a vertex
 * shader that turns the one shared body shape (bodyShape.ts) into each person, and a
 * fragment shader that dresses them.
 *
 * Per person (instanced attributes, filled by PeopleView):
 *   aSkin, aHair, aTop, aBottom, aAccent — colours (the accent is the hat, bag,
 *     umbrella or shoes' colour);
 *   aStyle — hair, top, bottoms, extras (see the STYLE numbers in looks.ts);
 *   aBody  — femininity of the build 0–1, girth, the top's pattern, shoe tone;
 *   aWalk  — walk-cycle phase (radians), stride amount 0–1, a personal clock for
 *            breathing and glancing round while standing.
 *
 * The vertex shader, in order: folds away the pieces this person doesn't have (a
 * skirt, a cap...), shapes the build (shoulders, hips, girth), then bends the joints:
 * hips, knees and ankles, shoulders and elbows swing with the walk cycle, the head
 * turns a little while standing, and the body bobs with each step.
 */

/** Warm fill light at night (streetlights and shop windows), so people aren't black. */
const glow = { uPeopleGlow: { value: new THREE.Color(0, 0, 0) } };

export function setPeopleNight(night: number): void {
  glow.uPeopleGlow.value.setRGB(0.22, 0.17, 0.12).multiplyScalar(night);
}

const v3 = (v: THREE.Vector3): string =>
  `vec3(${v.x.toFixed(4)}, ${v.y.toFixed(4)}, ${v.z.toFixed(4)})`;

const VERTEX_HEAD = /* glsl */ `
attribute vec3 aPart;
attribute vec3 aSkin;
attribute vec3 aHair;
attribute vec3 aTop;
attribute vec3 aBottom;
attribute vec3 aAccent;
attribute vec4 aStyle;
attribute vec4 aBody;
attribute vec4 aWalk;
varying vec4 vRest;
varying float vPart;
varying vec3 vSkin;
varying vec3 vHair;
varying vec3 vTop;
varying vec3 vBottom;
varying vec3 vAccent;
varying vec4 vStyle;
varying vec2 vBody;

vec3 personRotX(vec3 p, vec3 pivot, float a) {
  p -= pivot;
  float c = cos(a);
  float s = sin(a);
  return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c) + pivot;
}
vec3 personRotY(vec3 p, vec3 pivot, float a) {
  p -= pivot;
  float c = cos(a);
  float s = sin(a);
  return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + pivot;
}

// Does this person have optional piece \`piece\`?
bool personHas(float piece, vec4 style) {
  int p = int(piece + 0.5);
  int hair = int(style.x + 0.5);
  int top = int(style.y + 0.5);
  int bottom = int(style.z + 0.5);
  int extras = int(style.w + 0.5);
  if (p == ${PIECE.always}) return true;
  if (p == ${PIECE.hairCap}) return hair <= 4;
  if (p == ${PIECE.longHair}) return hair == 1;
  if (p == ${PIECE.ponytail}) return hair == 2;
  if (p == ${PIECE.cap}) return hair == 4;
  if (p == ${PIECE.beanie}) return hair == 5;
  if (p == ${PIECE.hem}) return top == 4 || top == 5 || bottom == 2;
  if (p == ${PIECE.backpack}) return (extras / 1) % 2 == 1;
  if (p == ${PIECE.bag}) return (extras / 2) % 2 == 1;
  if (p == ${PIECE.umbrella}) return (extras / 4) % 2 == 1;
  return false;
}
`;

/** Replaces <beginnormal_vertex>: works out the posed position and normal. */
const VERTEX_POSE = /* glsl */ `
vec3 objectNormal = normal;
vec3 personPos = position;
{
  float part = aPart.x;
  float side = position.x >= 0.0 ? 1.0 : -1.0;
  bool isTorso = part < 0.5;
  bool isLeg = part > 1.5 && part < 7.5;
  bool isArm = part > 7.5;
  bool rightLimb = part > 4.5 && part < 7.5 || part > 9.5;
  float limbSide = rightLimb ? 1.0 : -1.0;

  // Build: narrower shoulders and wider hips toward a feminine frame, and girth.
  float fem = aBody.x;
  float girth = aBody.y;
  float shoulderS = mix(1.0, 0.86, fem) * mix(1.0, girth, 0.5);
  float hipS = mix(1.0, 1.07, fem) * mix(1.0, girth, 0.6);
  vec3 p = position;
  vec3 n = normal;
  if (isTorso) {
    float upper = smoothstep(0.95, 1.38, p.y);
    p.x *= mix(hipS, shoulderS, upper);
    p.z *= mix(1.0, girth, 0.7);
    // A rounder belly with girth, and a little chest with a feminine frame.
    float belly = smoothstep(0.92, 1.08, p.y) * (1.0 - smoothstep(1.12, 1.3, p.y));
    float chest = smoothstep(1.17, 1.26, p.y) * (1.0 - smoothstep(1.3, 1.38, p.y));
    if (p.z < 0.0) p.z -= (girth - 1.0) * 0.16 * belly + fem * 0.02 * chest;
  }
  vec3 hip = ${v3(JOINTS.hip)};
  vec3 knee = ${v3(JOINTS.knee)};
  vec3 ankle = ${v3(JOINTS.ankle)};
  vec3 shoulder = ${v3(JOINTS.shoulder)};
  vec3 elbow = ${v3(JOINTS.elbow)};
  hip.x *= limbSide;
  knee.x *= limbSide;
  ankle.x *= limbSide;
  shoulder.x *= limbSide;
  elbow.x *= limbSide;
  float limbScale = mix(1.0, girth, 0.55);
  if (isLeg) {
    // Thicker legs round their own line, set as wide as the hips.
    float jointX = hip.x;
    if (part != ${PART.footL}.0 && part != ${PART.footR}.0) {
      p.x = jointX + (p.x - jointX) * limbScale;
      p.z *= limbScale;
    }
    float shift = hip.x * (hipS - 1.0);
    p.x += shift;
    hip.x += shift;
    knee.x += shift;
    ankle.x += shift;
  }
  if (isArm) {
    float jointX = elbow.x;
    p.x = jointX + (p.x - jointX) * limbScale;
    p.z *= limbScale;
    float shift = shoulder.x * (shoulderS - 1.0);
    p.x += shift;
    shoulder.x += shift;
    elbow.x += shift;
  }

  // The walk: a full cycle is two steps. Phase 0: the left leg swings forward past
  // the right one. Arms swing against the legs.
  float phase = aWalk.x;
  float amp = aWalk.y;
  float legPhase = rightLimb ? phase + 3.14159265 : phase;
  float hipA = 0.42 * amp * sin(legPhase);
  float swing = max(0.0, cos(legPhase + 0.35));
  float kneeA = -amp * (0.1 + 0.85 * swing * swing);
  float ankleA = -0.55 * (hipA + kneeA) * amp + 0.12 * amp * sin(legPhase - 0.6);
  float shoulderA = -0.3 * amp * sin(legPhase);
  float elbowA = 0.12 + 0.2 * amp + 0.1 * amp * max(0.0, -sin(legPhase));
  // Standing: arms hang, slightly bent.
  bool umbrella = personHas(${PIECE.umbrella}.0, aStyle);
  if (umbrella && rightLimb && isArm) {
    shoulderA = ${UMBRELLA_POSE.shoulder.toFixed(3)};
    elbowA = ${UMBRELLA_POSE.elbow.toFixed(3)};
  }

  if (part == ${PART.footL}.0 || part == ${PART.footR}.0) {
    p = personRotX(p, ankle, ankleA);
    n = personRotX(n, vec3(0.0), ankleA);
  }
  if (part == ${PART.shinL}.0 || part == ${PART.shinR}.0 || part == ${PART.footL}.0 || part == ${PART.footR}.0) {
    p = personRotX(p, knee, kneeA);
    n = personRotX(n, vec3(0.0), kneeA);
  }
  if (isLeg) {
    p = personRotX(p, hip, hipA);
    n = personRotX(n, vec3(0.0), hipA);
  }
  if (part == ${PART.forearmL}.0 || part == ${PART.forearmR}.0) {
    p = personRotX(p, elbow, elbowA);
    n = personRotX(n, vec3(0.0), elbowA);
  }
  if (isArm) {
    p = personRotX(p, shoulder, shoulderA);
    n = personRotX(n, vec3(0.0), shoulderA);
  }

  // Standing still: breathing, and now and then a glance to one side.
  float still = 1.0 - amp;
  float clock = aWalk.z;
  if (part == ${PART.head}.0) {
    float look = still * 0.45 * sin(clock * 0.21) * smoothstep(0.3, 0.9, sin(clock * 0.13 + 1.0));
    p = personRotY(p, vec3(0.0, 1.5, 0.0), look);
    n = personRotY(n, vec3(0.0), look);
  }
  if (p.y > 1.15) p.y += still * 0.004 * sin(clock * 1.6) * smoothstep(1.15, 1.45, p.y);

  // Each step lifts the body a touch as the legs pass under it; a slight lean forward.
  p.y += amp * 0.02 * (cos(2.0 * phase) - 1.0);
  p.z -= amp * 0.04 * smoothstep(0.9, 1.8, p.y);

  if (!personHas(aPart.z, aStyle)) {
    // Not part of this outfit: fold every corner to one point, so nothing is drawn.
    p = vec3(0.0, -1.0, 0.0);
  }
  personPos = p;
  objectNormal = normalize(n);

  vRest = vec4(position, aPart.y);
  vPart = part;
  vSkin = aSkin;
  vHair = aHair;
  vTop = aTop;
  vBottom = aBottom;
  vAccent = aAccent;
  vStyle = aStyle;
  vBody = aBody.zw;
}
#ifdef USE_TANGENT
  vec3 objectTangent = vec3( tangent.xyz );
#endif
`;

const FRAGMENT_HEAD = /* glsl */ `
uniform vec3 uPeopleGlow;
varying vec4 vRest;
varying float vPart;
varying vec3 vSkin;
varying vec3 vHair;
varying vec3 vTop;
varying vec3 vBottom;
varying vec3 vAccent;
varying vec4 vStyle;
varying vec2 vBody;

// A pattern's strength, faded out where it's too fine to draw without shimmering.
float personFine(float x) {
  return 1.0 - smoothstep(0.25, 0.6, fwidth(x));
}

vec3 personTopColor(vec3 rest, vec3 top, float pattern) {
  int pat = int(pattern + 0.5);
  if (pat == 1) {
    // Horizontal stripes.
    float k = rest.y * 18.0;
    float stripe = smoothstep(0.35, 0.5, abs(fract(k) - 0.5));
    return mix(top, mix(top, vec3(0.93), 0.75), stripe * personFine(k));
  }
  if (pat == 2) {
    // A check, like a flannel shirt.
    float kx = rest.x * 22.0;
    float ky = rest.y * 22.0;
    float bands = step(0.5, fract(kx)) + step(0.5, fract(ky));
    float fine = personFine(kx) * personFine(ky);
    return mix(top, top * (0.55 + 0.25 * bands), fine);
  }
  if (pat == 3 && rest.z < -0.06 && rest.y > 1.18 && rest.y < 1.34 && abs(rest.x) < 0.075) {
    // A print on the chest.
    return mix(top, vec3(0.92, 0.9, 0.84), 0.7);
  }
  return top;
}
`;

/** Replaces <color_fragment>: what this bit of the person is made of. */
const FRAGMENT_COLOR = /* glsl */ `
{
  vec3 rest = vRest.xyz;
  int region = int(vRest.w + 0.5);
  int hair = int(vStyle.x + 0.5);
  int top = int(vStyle.y + 0.5);
  int bottom = int(vStyle.z + 0.5);
  float pattern = vBody.x;
  bool longSleeves = top != 0 && top != 5;
  vec3 topColor = personTopColor(rest, vTop, pattern);
  vec3 col = vSkin;
  if (region == ${REGION.skin}) {
    col = vSkin;
    if (vPart == ${PART.head}.0 && rest.z < -0.05) {
      // A hint of a face: shaded eyes under the brows, and lips.
      vec2 e = vec2(abs(rest.x) - 0.033, rest.y - 1.654);
      float eye = length(e * vec2(1.0, 1.8));
      col *= mix(0.55, 1.0, smoothstep(0.008, 0.016, eye));
      float brow = length(vec2(abs(rest.x) - 0.034, (rest.y - 1.676) * 3.0));
      col = mix(col, vHair * 0.8, 0.6 * (1.0 - smoothstep(0.012, 0.022, brow)));
      float lips = length(vec2(rest.x * 0.55, (rest.y - 1.588) * 2.2));
      col = mix(col, col * vec3(0.82, 0.62, 0.6), 1.0 - smoothstep(0.008, 0.014, lips));
    }
  } else if (region == ${REGION.torso}) {
    // The top down to its hem, then the trousers or skirt.
    float hem = top == 2 || top == 3 ? 0.9 : 0.97;
    col = rest.y > hem ? topColor : vBottom;
    if (top == 5 && rest.y <= hem) col = topColor; // a dress
    if (top == 3 && rest.z < 0.0 && abs(rest.x) < 0.045 && rest.y > hem) {
      col = vec3(0.86, 0.85, 0.82); // an open jacket over a pale shirt
    }
    // Round neckline on T-shirts and dresses.
    if ((top == 0 || top == 5) && rest.z < 0.0 && rest.y > 1.4 && abs(rest.x) < 0.07) col = vSkin;
    // A belt on trousers.
    if ((bottom == 0 || bottom == 1) && rest.y > 0.955 && rest.y < 0.975 && top != 2 && top != 3 && top != 4) {
      col = vec3(0.12, 0.09, 0.07);
    }
  } else if (region == ${REGION.arm}) {
    float sleeveEnd = longSleeves ? 0.9 : 1.29;
    col = rest.y > sleeveEnd ? topColor : vSkin;
    if (top == 5) col = vSkin; // sleeveless dress
  } else if (region == ${REGION.leg}) {
    float legEnd = bottom == 1 ? 0.57 : 0.09; // shorts or full length
    col = rest.y > legEnd ? vBottom : vSkin;
    if (bottom == 2 || top == 5) col = mix(vSkin, vec3(0.08), vBody.y > 0.5 ? 0.0 : 0.85); // tights
    // Turn-ups and a darker crease line on trousers.
    if (bottom == 0) col *= 0.93 + 0.07 * smoothstep(0.0, 0.02, abs(rest.z + 0.04));
  } else if (region == ${REGION.shoe}) {
    col = vec3(mix(0.1, 0.92, vBody.y));
    col = mix(col, vAccent, 0.25);
    if (rest.y < 0.016) col = vBody.y > 0.5 ? vec3(0.2) : vec3(0.85); // soles
  } else if (region == ${REGION.hair}) {
    col = hair == 3 ? mix(vHair, vSkin, 0.45) : vHair; // a buzz cut shows the scalp
    col *= 0.9 + 0.1 * sin(rest.x * 400.0 + rest.y * 90.0) * personFine(rest.x * 60.0);
  } else if (region == ${REGION.hat}) {
    col = vAccent;
  } else if (region == ${REGION.bag}) {
    col = mix(vAccent, vec3(0.16, 0.11, 0.08), 0.45);
  } else if (region == ${REGION.canopy}) {
    col = vAccent;
  } else if (region == ${REGION.dark}) {
    col = vec3(0.05);
  } else if (region == ${REGION.hem}) {
    col = top == 4 || top == 5 ? topColor : vBottom;
  }
  diffuseColor.rgb *= col;
}
`;

export function createPeopleMaterial(): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, glow);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}`)
      .replace('#include <beginnormal_vertex>', VERTEX_POSE)
      .replace('#include <begin_vertex>', 'vec3 transformed = personPos;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_HEAD}`)
      .replace('#include <color_fragment>', FRAGMENT_COLOR)
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uPeopleGlow;',
      );
  };
  material.customProgramCacheKey = () => 'people';
  return material;
}
