import { createStore, type StoreApi } from 'zustand/vanilla';
import type { City } from '../sim/city/generateCity';
import type { Vec2 } from '../sim/geometry';
import { TripClock } from '../sim/trip/clock';
import { Trip } from '../sim/trip/trip';
import type { NewDrive } from './account/drives';
import type { CityLook } from './cities';
import {
  clampMinutes,
  loadSave,
  writeSave,
  type KeyValueStorage,
  type SaveData,
  type Settings,
  type TimeOfDay,
  type Weather,
} from './persistence';

/**
 * The app's flow: setup → driving → trip complete (→ break → setup).
 *
 * This is the one place that starts, pauses, ends and saves trips. React screens call
 * its actions and read its store; the 3D engine asks it for the current trip time.
 * It's plain TypeScript with the clocks and storage passed in, so tests can drive a
 * whole session with a fake clock.
 *
 * `tick()` is called about once a second by a background timer that keeps running in
 * hidden tabs (browsers stop drawing frames there). That is what notices a trip ending
 * while you're studying in another tab, saves it, and keeps the tab title counting.
 */

export type Screen = 'setup' | 'driving' | 'complete' | 'break';

export interface TripSummary {
  plannedMinutes: number;
  /** Settings at the start of this trip, not the settings of the next trip. */
  settings: Pick<Settings, 'timeOfDay' | 'weather' | 'traffic' | 'preference'>;
  studiedSeconds: number;
  distanceMeters: number;
  completed: boolean;
  /** Seconds early (−) or late (+) when the car parked; null if ended early. */
  arrivalError: number | null;
  /** The road the car drove, sampled every few meters, for the summary map. */
  path: Vec2[];
}

export interface SessionState {
  screen: Screen;
  settings: Settings;
  paused: boolean;
  /** Seconds left on the trip timer, or on the break. */
  timeLeft: number;
  summary: TripSummary | null;
}

export interface SessionDeps {
  city: City;
  storage: KeyValueStorage;
  /** Monotonic milliseconds (performance.now in the app). */
  now(): number;
  /** Wall-clock milliseconds since 1970 (Date.now in the app), for history dates. */
  wallClock(): number;
  /** Time multiplier for checking long trips quickly (1 = real time). */
  speedUp?: number;
  /** How the city is drawn (see cities.ts). Classic unless the city says otherwise. */
  look?: CityLook;
  /** Settings the city fixes (Bayside is always night). They override what's saved. */
  fixedSettings?: Partial<Settings>;
  /**
   * Called when a drive of at least a minute ends, so the app can save it to your
   * account. The city is added by the caller, which knows which one this page drives.
   */
  onTripFinished?(drive: Omit<NewDrive, 'city'>): void;
}

/** Drives ended before this many seconds of study aren't worth keeping. */
export const MIN_SAVED_SECONDS = 60;

export const BREAK_SECONDS = 5 * 60;

/** How busy the sidewalks are at each time of day (1 = a normal afternoon). */
const CROWD_BY_TIME: Record<TimeOfDay, number> = {
  morning: 0.8,
  afternoon: 1,
  sunset: 0.95,
  night: 0.7,
};
/** Fewer people stay out in the rain or fog. */
const CROWD_BY_WEATHER: Record<Weather, number> = { clear: 1, rain: 0.6, fog: 0.85 };

export function crowdFor(timeOfDay: TimeOfDay, weather: Weather): number {
  return CROWD_BY_TIME[timeOfDay] * CROWD_BY_WEATHER[weather];
}
/** If the car somehow hasn't parked this long after the timer, finish anyway. */
const OVERTIME_GRACE = 10;
/** Spacing of the points kept for the summary map (m). */
const PATH_SPACING = 10;

export interface Session {
  store: StoreApi<SessionState>;
  city: City;
  look: CityLook;
  /** Names of the settings the city fixes, so the setup screen can lock them. */
  fixedSettings: ReadonlyArray<keyof Settings>;
  /** The trip being driven, or null when not driving. */
  trip(): Trip | null;
  /** Trip time in seconds (frozen while paused). */
  tripTime(): number;
  updateSettings(changes: Partial<Settings>): void;
  startTrip(): void;
  togglePause(): void;
  pause(): void;
  resume(): void;
  endTrip(): void;
  startBreak(): void;
  backToSetup(): void;
  tick(): void;
}

export function createSession(deps: SessionDeps): Session {
  const speedUp = deps.speedUp ?? 1;
  // No study history is kept: each drive starts fresh. Clear anything saved by older
  // versions (settings stay).
  let save: SaveData = { ...loadSave(deps.storage), history: [] };
  writeSave(deps.storage, save);
  let trip: Trip | null = null;
  let clock = new TripClock();
  let tripStartedAt = 0;
  let breakEndsAt = 0;
  // The city's fixed settings win over the saved ones, but never overwrite them: go
  // back to another city and your own choice is still there.
  const fixed = deps.fixedSettings ?? {};
  const inEffect = (settings: Settings): Settings => ({ ...settings, ...fixed });
  let tripSettings = inEffect(save.settings);

  const store = createStore<SessionState>()(() => ({
    screen: 'setup',
    settings: inEffect(save.settings),
    paused: false,
    timeLeft: 0,
    summary: null,
  }));

  const tripTime = (): number => clock.elapsed(deps.now()) * speedUp;

  const persist = (next: SaveData): void => {
    save = next;
    writeSave(deps.storage, save);
    store.setState({ settings: inEffect(save.settings) });
  };

  /** Ends the current trip, shows its summary and hands it on to be saved. */
  const finish = (completed: boolean): void => {
    if (!trip) return;
    const t = tripTime();
    trip.advanceTo(t);
    const studied = completed ? trip.duration : Math.min(t, trip.duration);
    const { timeOfDay, weather, traffic, preference } = tripSettings;
    const summary: TripSummary = {
      settings: { timeOfDay, weather, traffic, preference },
      plannedMinutes: trip.duration / 60,
      studiedSeconds: studied,
      distanceMeters: trip.distance,
      completed,
      arrivalError:
        completed && trip.arrivalTime !== null ? trip.arrivalTime - trip.duration : null,
      path: drivenPath(trip),
    };
    trip = null;
    store.setState({ screen: 'complete', paused: false, timeLeft: 0, summary });
    if (studied >= MIN_SAVED_SECONDS) {
      deps.onTripFinished?.({
        startedAt: tripStartedAt,
        plannedMinutes: summary.plannedMinutes,
        studiedSeconds: studied,
        distanceKm: summary.distanceMeters / 1000,
        completed,
        timeOfDay,
        weather,
        traffic,
        route: preference,
      });
    }
  };

  const session: Session = {
    store,
    city: deps.city,
    look: deps.look ?? 'classic',
    fixedSettings: Object.keys(fixed) as Array<keyof Settings>,
    trip: () => trip,
    tripTime,

    updateSettings(changes) {
      const settings = { ...save.settings, ...changes };
      settings.minutes = clampMinutes(settings.minutes);
      persist({ ...save, settings });
    },

    startTrip() {
      tripSettings = inEffect(save.settings);
      const { minutes, preference, traffic, timeOfDay, weather } = tripSettings;
      tripStartedAt = deps.wallClock();
      trip = new Trip({
        city: deps.city,
        duration: minutes * 60,
        preference,
        traffic,
        pedestrians: crowdFor(timeOfDay, weather),
        // Each trip gets a fresh route; the seed is still recorded for reproducing it.
        seed: tripStartedAt,
      });
      clock = new TripClock();
      clock.start(deps.now());
      store.setState({ screen: 'driving', paused: false, timeLeft: trip.duration, summary: null });
    },

    pause() {
      if (!trip || clock.paused) return;
      clock.pause(deps.now());
      store.setState({ paused: true });
    },

    resume() {
      if (!trip || !clock.paused) return;
      clock.resume(deps.now());
      store.setState({ paused: false });
    },

    togglePause() {
      if (clock.paused) session.resume();
      else session.pause();
    },

    endTrip() {
      finish(false);
    },

    startBreak() {
      breakEndsAt = deps.now() + (BREAK_SECONDS * 1000) / speedUp;
      store.setState({ screen: 'break', timeLeft: BREAK_SECONDS, summary: null });
    },

    backToSetup() {
      trip = null;
      store.setState({ screen: 'setup', paused: false, timeLeft: 0, summary: null });
    },

    tick() {
      const { screen } = store.getState();
      if (screen === 'break') {
        const left = ((breakEndsAt - deps.now()) / 1000) * speedUp;
        if (left <= 0) session.backToSetup();
        else store.setState({ timeLeft: left });
        return;
      }
      if (screen !== 'driving' || !trip) return;
      const t = tripTime();
      trip.advanceTo(t);
      store.setState({ timeLeft: Math.max(0, trip.duration - t) });
      if (trip.phase === 'parked' || t >= trip.duration + OVERTIME_GRACE) finish(true);
    },
  };
  return session;
}

/** Points along the part of the route already driven, for the summary map. */
function drivenPath(trip: Trip): Vec2[] {
  const path: Vec2[] = [];
  for (let s = 0; s < trip.distance; s += PATH_SPACING) path.push(trip.route.sample(s).pos);
  path.push(trip.route.sample(trip.distance).pos);
  return path;
}
