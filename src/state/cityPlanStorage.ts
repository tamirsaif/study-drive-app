import { parsePlan, type CityPlan } from '../sim/city/plan';
import type { KeyValueStorage } from './persistence';

/**
 * Saves the city you designed in the map editor, and whether trips should use it.
 * Kept apart from the main save so a broken plan can never break your settings or
 * trip history (and the other way round).
 */

export const PLAN_KEY = 'roadTripStudy.cityPlan';
export const CITY_CHOICE_KEY = 'roadTripStudy.city';

/** 'random': a seeded city. 'mine': yours from the map editor. 'bayside': the ready-made one. */
export type CityChoice = 'random' | 'mine' | 'bayside';
const CHOICES: readonly CityChoice[] = ['random', 'mine', 'bayside'];

export function loadPlan(storage: KeyValueStorage): CityPlan | null {
  try {
    const text = storage.getItem(PLAN_KEY);
    return text ? parsePlan(JSON.parse(text)) : null;
  } catch {
    return null;
  }
}

export function savePlan(storage: KeyValueStorage, plan: CityPlan): void {
  try {
    storage.setItem(PLAN_KEY, JSON.stringify(plan));
  } catch {
    // Storage full or blocked: the editor keeps working, it just won't remember.
  }
}

export function loadCityChoice(storage: KeyValueStorage): CityChoice {
  try {
    const saved = storage.getItem(CITY_CHOICE_KEY) as CityChoice | null;
    return saved && CHOICES.includes(saved) ? saved : 'random';
  } catch {
    return 'random';
  }
}

export function saveCityChoice(storage: KeyValueStorage, choice: CityChoice): void {
  try {
    storage.setItem(CITY_CHOICE_KEY, choice);
  } catch {
    // Same as above: not remembered, nothing breaks.
  }
}
