import { formatClock } from '../lib/format';
import { generateCity, type City } from '../sim/city/generateCity';
import { checkPlan } from '../sim/city/planCheck';
import { baysideCity } from '../sim/city/presets/bayside';
import { appAccount } from './account/accountApp';
import { BAYSIDE_STYLE, CLASSIC_STYLE, type CityStyle } from './cities';
import { loadCityChoice, loadPlan, saveCityChoice, type CityChoice } from './cityPlanStorage';
import { createSession, type Session, type SessionState } from './session';

/**
 * Wires the session to the real browser: the city, localStorage, the clocks, a
 * background tick, and the tab title. Created once, on first use.
 */

const TICK_MS = 1000;
const APP_NAME = 'Study Drive';

/** The cities you can drive today. The random city and your own are coming later. */
export const OPEN_CITIES: readonly CityChoice[] = ['bayside'];

let instance: Session | null = null;

/** Which city this page is driving, and whether a city from the map editor can be driven. */
export interface CityInfo {
  choice: CityChoice;
  /** Name of your saved city, or null if there is none. */
  myCityName: string | null;
  /** False when the saved city still has problems to fix in the editor. */
  myCityReady: boolean;
}

let cityInfo: CityInfo = { choice: 'random', myCityName: null, myCityReady: false };

export function currentCity(): CityInfo {
  return cityInfo;
}

/**
 * Switches between the random city, yours and Bayside. The city is built once per
 * page, so this saves the choice and reloads.
 */
export function chooseCity(choice: CityChoice): void {
  saveCityChoice(window.localStorage, choice);
  window.location.reload();
}

/**
 * The city this page drives: Bayside, or your city from the map editor if you chose it
 * and it has no problems, or else the seeded random one.
 */
function pickCity(params: URLSearchParams): { city: City; style: CityStyle } {
  const storage = window.localStorage;
  const plan = loadPlan(storage);
  const mine = plan ? checkPlan(plan).city : null;
  const saved = loadCityChoice(storage);
  // For now only Bayside is open; the others show "Coming soon" on the setup screen.
  const choice: CityChoice = OPEN_CITIES.includes(saved) ? saved : 'bayside';
  cityInfo = { choice, myCityName: plan?.name ?? null, myCityReady: mine !== null };
  if (choice === 'bayside') return { city: baysideCity(), style: BAYSIDE_STYLE };
  if (choice === 'mine' && mine) return { city: mine, style: CLASSIC_STYLE };
  return { city: generateCity(params.get('seed') ?? '1'), style: CLASSIC_STYLE };
}

export function appSession(): Session {
  if (instance) return instance;
  const params = new URLSearchParams(window.location.search);
  const speed = Number(params.get('speed'));
  const { city, style } = pickCity(params);
  instance = createSession({
    city,
    look: style.look,
    fixedSettings: style.fixedSettings,
    storage: window.localStorage,
    now: () => performance.now(),
    wallClock: () => Date.now(),
    onTripFinished: (drive) => void appAccount()?.recordDrive({ ...drive, city: cityInfo.choice }),
    // ?speed=10 runs time faster, for checking long trips quickly.
    speedUp: Number.isFinite(speed) && speed > 0 && speed <= 600 ? speed : 1,
  });
  startTicker(instance.tick);
  const session = instance;
  session.store.subscribe((state) => updateTitle(state));
  updateTitle(session.store.getState());
  return session;
}

/**
 * Calls `tick` about once a second, even in a hidden tab. Ordinary timers in hidden
 * tabs can be slowed to once a minute by the browser; timers inside a Web Worker are
 * not, so the worker sends a message every second and the page ticks on each one.
 */
function startTicker(tick: () => void): void {
  try {
    const code = `setInterval(() => postMessage(0), ${TICK_MS});`;
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const worker = new Worker(url);
    worker.onmessage = () => tick();
  } catch {
    // Workers unavailable: a normal timer still works, just slower when hidden.
    window.setInterval(tick, TICK_MS);
  }
}

/** "23:14 — Study Drive" while driving, so the time is visible from another tab. */
function updateTitle(state: SessionState): void {
  let title = APP_NAME;
  if (state.screen === 'driving') {
    title = `${state.paused ? 'Paused ' : ''}${formatClock(state.timeLeft)} — ${APP_NAME}`;
  } else if (state.screen === 'break') {
    title = `Break ${formatClock(state.timeLeft)} — ${APP_NAME}`;
  } else if (state.screen === 'complete') {
    title = `${state.summary?.completed ? 'Trip complete' : 'Trip ended'} — ${APP_NAME}`;
  }
  if (document.title !== title) document.title = title;
}
