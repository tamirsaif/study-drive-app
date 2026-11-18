import type { City } from '../sim/city/generateCity';
import { pointAlong, rectCenter, type Vec2 } from '../sim/geometry';
import type { TimeOfDay, Weather } from '../state/persistence';

/**
 * Where to stand to take pretty pictures of a city, for the home screen: its
 * landmarks, the Skyline Bridge, downtown, a billboard by the highway and a main
 * street. Each picture is taken at a time of day chosen to suit it.
 */

export interface PhotoSpot {
  /** What the picture shows. */
  subject: 'bridge' | 'landmark' | 'downtown' | 'billboard' | 'street' | 'beach';
  /** Camera position on the map, and its height (m). */
  eye: Vec2;
  eyeHeight: number;
  /** The point it looks at, and that point's height (m). */
  target: Vec2;
  targetHeight: number;
  timeOfDay: TimeOfDay;
  weather: Weather;
}

/** Times of day handed out to the pictures in turn: night is the hero look. */
const MOODS: Array<[TimeOfDay, Weather]> = [
  ['night', 'clear'],
  ['sunset', 'clear'],
  ['afternoon', 'clear'],
  ['night', 'rain'],
  ['morning', 'clear'],
  ['sunset', 'clear'],
  ['night', 'clear'],
  ['afternoon', 'clear'],
];

const MAX_PHOTOS = 8;

/** Up to eight viewpoints round the city, each with its time of day. */
export function photoSpots(city: City): PhotoSpot[] {
  const spots: Array<Omit<PhotoSpot, 'timeOfDay' | 'weather'>> = [];
  const centre = rectCenter(city.bounds);

  // The Skyline Bridge, seen from its highway end looking into downtown.
  const bridge = city.graph.edges.find((e) => e.elevated && e.type === 'arterial');
  if (bridge) {
    const from = pointAlong(bridge.centerline, bridge.length * 0.12).pos;
    const to = pointAlong(bridge.centerline, bridge.length * 0.75).pos;
    spots.push({
      subject: 'bridge',
      eye: from,
      eyeHeight: bridge.peak * 0.6 + 4,
      target: to,
      targetHeight: 30,
    });
  }

  // Downtown: the tallest building, from well outside downtown and above the rooftops,
  // so no nearer building fills the picture.
  const tallest = city.buildings.reduce(
    (best, b) => (b.height + (b.tower?.height ?? 0) > best.height ? { b, height: b.height } : best),
    { b: city.buildings[0], height: -1 },
  ).b;
  if (tallest) {
    const t = rectCenter(tallest.footprint);
    const away = normalized({ x: t.x - centre.x + 0.3, y: t.y - centre.y - 1 });
    spots.push({
      subject: 'downtown',
      eye: { x: t.x + away.x * 480, y: t.y + away.y * 480 },
      eyeHeight: 70,
      target: t,
      targetHeight: tallest.height * 0.45,
    });
  }

  // Each landmark, from a little off its long axis and above the trees.
  for (const l of city.landmarks) {
    if (l.kind === 'pond') continue;
    // The landmark tower is very tall: step well back to fit it in.
    const tall = l.kind === 'tower';
    const reach = tall ? 300 : Math.max(l.size.x, l.size.y) * 0.9 + 45;
    const angle = l.heading + Math.PI * 0.62;
    spots.push({
      subject: 'landmark',
      eye: { x: l.center.x + Math.cos(angle) * reach, y: l.center.y + Math.sin(angle) * reach },
      eyeHeight: tall ? 45 : Math.min(30, 8 + l.height * 0.4),
      target: l.center,
      targetHeight: tall ? l.height * 0.5 : Math.min(l.height * 0.45, 40),
    });
  }

  // A billboard beside the highway, from the road.
  const post = city.billboards.find((b) => b.mount === 'post');
  if (post) {
    const along = { x: -Math.sin(post.heading), y: Math.cos(post.heading) };
    const out = { x: Math.cos(post.heading), y: Math.sin(post.heading) };
    spots.push({
      subject: 'billboard',
      eye: {
        x: post.pos.x + out.x * 30 + along.x * 55,
        y: post.pos.y + out.y * 30 + along.y * 55,
      },
      eyeHeight: 3,
      target: post.pos,
      targetHeight: post.base + 2,
    });
  }

  // Down a main street, a little above the traffic, part way out of downtown where
  // shopfronts and neon line both sides.
  const streets = city.graph.edges
    .filter((e) => e.type === 'arterial' && !e.elevated)
    .sort(
      (a, b) =>
        distanceToCentre(a.centerline[0], centre) - distanceToCentre(b.centerline[0], centre),
    );
  const street = streets[Math.floor(streets.length * 0.35)];
  if (street) {
    const start = pointAlong(street.centerline, 0).pos;
    const end = pointAlong(street.centerline, street.length).pos;
    spots.push({ subject: 'street', eye: start, eyeHeight: 7, target: end, targetHeight: 3 });
  }

  return spots.slice(0, MAX_PHOTOS).map((spot, i) => {
    const [timeOfDay, weather] = MOODS[i % MOODS.length] ?? ['night', 'clear'];
    return { ...spot, timeOfDay, weather };
  });
}

/**
 * The beach at sunset, for Bayside's city card: from the west end of the sand, a little
 * above it, looking along the shore with the sea on the left and the promenade, the
 * Ferris wheel and the skyline on the right. Null for a city with no beach.
 */
export function beachSpot(city: City): PhotoSpot | null {
  const terrain = city.scenery?.terrain;
  if (!terrain) return null;
  const { beachTopY, beachMinX, beachDepth } = terrain;
  return {
    subject: 'beach',
    eye: { x: beachMinX + 30, y: beachTopY + beachDepth * 0.45 },
    eyeHeight: 7,
    target: { x: beachMinX + 330, y: beachTopY - 30 },
    targetHeight: 10,
    timeOfDay: 'sunset',
    weather: 'clear',
  };
}

/** The view used for the time-of-day pictures: the skyline, or else the first spot. */
export function timeOfDaySpot(spots: readonly PhotoSpot[]): PhotoSpot | null {
  return spots.find((s) => s.subject === 'downtown') ?? spots[0] ?? null;
}

function normalized(v: Vec2): Vec2 {
  const len = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / len, y: v.y / len };
}

function distanceToCentre(p: Vec2 | undefined, centre: Vec2): number {
  return p ? Math.hypot(p.x - centre.x, p.y - centre.y) : Infinity;
}
