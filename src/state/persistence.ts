import { ROUTE_PREFERENCES, type RoutePreference } from '../sim/routing/randomWalk';
import { TRAFFIC_LEVELS } from '../sim/traffic/levels';

/**
 * Saving to the browser's localStorage: last-used settings and trip history.
 *
 * The saved data carries a version number, so a later release can change the format
 * and convert old data instead of breaking it. Everything read back is checked field
 * by field: storage can hold anything (an old version, a half-written value, a user
 * poking at it in dev tools), so bad or missing fields fall back to defaults.
 */

export const STORAGE_KEY = 'roadTripStudy';
export const SAVE_VERSION = 1;
export const MAX_HISTORY = 500;
export const MIN_MINUTES = 5;
export const MAX_MINUTES = 180;

/** Traffic levels are defined by the simulation (see sim/traffic/levels.ts). */
export const TRAFFIC = TRAFFIC_LEVELS;
export const WEATHER = ['clear', 'rain', 'fog'] as const;
export const TIME_OF_DAY = ['morning', 'afternoon', 'sunset', 'night'] as const;
export const RADIO = ['off', 'lofi', 'jazz', 'ambient'] as const;

export type Traffic = (typeof TRAFFIC)[number];
export type Weather = (typeof WEATHER)[number];
export type TimeOfDay = (typeof TIME_OF_DAY)[number];
export type Radio = (typeof RADIO)[number];

export interface Settings {
  minutes: number;
  preference: RoutePreference;
  traffic: Traffic;
  weather: Weather;
  timeOfDay: TimeOfDay;
  radio: Radio;
  /** 0 to 1. */
  volume: number;
  muted: boolean;
}

export interface TripRecord {
  id: string;
  /** When the trip started (ms since 1970, local wall clock). */
  startedAt: number;
  plannedMinutes: number;
  /** Seconds actually studied (paused time doesn't count). */
  studiedSeconds: number;
  distanceKm: number;
  completed: boolean;
}

export interface SaveData {
  version: typeof SAVE_VERSION;
  settings: Settings;
  history: TripRecord[];
}

/** The part of localStorage we use, so tests can pass a fake. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const DEFAULT_SETTINGS: Settings = {
  minutes: 25,
  preference: 'normal',
  traffic: 'light',
  weather: 'clear',
  timeOfDay: 'afternoon',
  radio: 'lofi',
  volume: 0.7,
  muted: false,
};

export function defaultSave(): SaveData {
  return { version: SAVE_VERSION, settings: { ...DEFAULT_SETTINGS }, history: [] };
}

/** Reads saved data, falling back to defaults for anything missing or invalid. */
export function parseSave(raw: string | null): SaveData {
  if (!raw) return defaultSave();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return defaultSave();
  }
  if (!isObject(data) || data.version !== SAVE_VERSION) return defaultSave();
  const history = Array.isArray(data.history)
    ? data.history.map(parseRecord).filter((r): r is TripRecord => r !== null)
    : [];
  return {
    version: SAVE_VERSION,
    settings: parseSettings(data.settings),
    history: history.slice(-MAX_HISTORY),
  };
}

export function loadSave(storage: KeyValueStorage): SaveData {
  try {
    return parseSave(storage.getItem(STORAGE_KEY));
  } catch {
    // Storage can be blocked (private mode, strict settings): just start fresh.
    return defaultSave();
  }
}

export function writeSave(storage: KeyValueStorage, data: SaveData): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Full or blocked storage shouldn't stop the trip; the data just isn't kept.
  }
}

/** Adds a trip to the history, keeping only the most recent MAX_HISTORY. */
export function withTrip(data: SaveData, record: TripRecord): SaveData {
  return { ...data, history: [...data.history, record].slice(-MAX_HISTORY) };
}

export function clampMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return DEFAULT_SETTINGS.minutes;
  return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(minutes)));
}

function parseSettings(value: unknown): Settings {
  const s = isObject(value) ? value : {};
  return {
    minutes: typeof s.minutes === 'number' ? clampMinutes(s.minutes) : DEFAULT_SETTINGS.minutes,
    preference: oneOf(s.preference, ROUTE_PREFERENCES, DEFAULT_SETTINGS.preference),
    traffic: oneOf(s.traffic, TRAFFIC, DEFAULT_SETTINGS.traffic),
    weather: oneOf(s.weather, WEATHER, DEFAULT_SETTINGS.weather),
    timeOfDay: oneOf(s.timeOfDay, TIME_OF_DAY, DEFAULT_SETTINGS.timeOfDay),
    radio: oneOf(s.radio, RADIO, DEFAULT_SETTINGS.radio),
    volume:
      typeof s.volume === 'number' && Number.isFinite(s.volume)
        ? Math.min(1, Math.max(0, s.volume))
        : DEFAULT_SETTINGS.volume,
    muted: typeof s.muted === 'boolean' ? s.muted : DEFAULT_SETTINGS.muted,
  };
}

function parseRecord(value: unknown): TripRecord | null {
  if (!isObject(value)) return null;
  const { id, startedAt, plannedMinutes, studiedSeconds, distanceKm, completed } = value;
  if (
    typeof id !== 'string' ||
    !isNumber(startedAt) ||
    !isNumber(plannedMinutes) ||
    !isNumber(studiedSeconds) ||
    !isNumber(distanceKm) ||
    typeof completed !== 'boolean' ||
    studiedSeconds < 0 ||
    distanceKm < 0
  ) {
    return null;
  }
  return { id, startedAt, plannedMinutes, studiedSeconds, distanceKm, completed };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === 'string' && (options as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}
