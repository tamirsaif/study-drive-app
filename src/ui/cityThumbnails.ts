import { CityMap } from '../render/cityMap';
import { generateCity, type City } from '../sim/city/generateCity';
import { checkPlan } from '../sim/city/planCheck';
import { baysideCity } from '../sim/city/presets/bayside';
import { loadPlan, type CityChoice } from '../state/cityPlanStorage';

/**
 * Little top-down maps of each city for the city choices. Building a city and drawing
 * its map takes a moment, so they're made one at a time, letting the page breathe in
 * between, and kept for the rest of the page's life.
 */

export type Thumbnails = Partial<Record<CityChoice, string>>;

const WIDTH = 480;
const HEIGHT = 300;
const made: Thumbnails = {};

/**
 * Makes the thumbnails, calling `onUpdate` as each one is ready. The city being
 * driven is drawn first (it's already built). Returns a function that stops early.
 */
export function cityThumbnails(
  current: City,
  currentChoice: CityChoice,
  onUpdate: (thumbs: Thumbnails) => void,
): () => void {
  const builders: Record<CityChoice, () => City | null> = {
    bayside: () => baysideCity(),
    random: () => generateCity(new URLSearchParams(window.location.search).get('seed') ?? '1'),
    mine: () => {
      const plan = loadPlan(window.localStorage);
      return plan ? checkPlan(plan).city : null;
    },
  };
  const order: CityChoice[] = [
    currentChoice,
    ...(['bayside', 'random', 'mine'] as const).filter((c) => c !== currentChoice),
  ];
  let stopped = false;
  let timer = 0;
  const next = (i: number): void => {
    if (stopped) return;
    onUpdate({ ...made });
    const choice = order[i];
    if (!choice) return;
    if (!made[choice]) {
      const city = choice === currentChoice ? current : builders[choice]();
      if (city) made[choice] = draw(city);
    }
    timer = window.setTimeout(() => next(i + 1), 30);
  };
  timer = window.setTimeout(() => next(0), 0);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}

function draw(city: City): string {
  const map = new CityMap(city);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  map.draw(ctx, WIDTH, HEIGHT, map.fit(WIDTH, HEIGHT), null);
  return canvas.toDataURL('image/png');
}
