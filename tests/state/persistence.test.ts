import { describe, expect, it } from 'vitest';
import {
  defaultSave,
  loadSave,
  MAX_HISTORY,
  parseSave,
  SAVE_VERSION,
  STORAGE_KEY,
  withTrip,
  writeSave,
  type TripRecord,
} from '../../src/state/persistence';
import { MemoryStorage } from './fakes';

const trip = (n: number): TripRecord => ({
  id: String(n),
  startedAt: 1_700_000_000_000 + n,
  plannedMinutes: 25,
  studiedSeconds: 1500,
  distanceKm: 12.3,
  completed: true,
});

describe('saving', () => {
  it('saves and loads back the same data', () => {
    const storage = new MemoryStorage();
    const data = withTrip(
      { ...defaultSave(), settings: { ...defaultSave().settings, minutes: 50, weather: 'rain' } },
      trip(1),
    );
    writeSave(storage, data);
    expect(loadSave(storage)).toEqual(data);
  });

  it('starts fresh when nothing is saved, or the data is broken', () => {
    expect(parseSave(null)).toEqual(defaultSave());
    expect(parseSave('{not json')).toEqual(defaultSave());
    expect(parseSave('[]')).toEqual(defaultSave());
    expect(parseSave(JSON.stringify({ version: 999, settings: {} }))).toEqual(defaultSave());
  });

  it('keeps good fields and replaces bad ones with defaults', () => {
    const defaults = defaultSave().settings;
    const loaded = parseSave(
      JSON.stringify({
        version: SAVE_VERSION,
        settings: { minutes: 4000, preference: 'flying', weather: 'fog', volume: 7, muted: 'yes' },
        history: [trip(1), { id: 2 }, 'junk', { ...trip(3), distanceKm: -1 }],
      }),
    );
    expect(loaded.settings.minutes).toBe(180);
    expect(loaded.settings.preference).toBe(defaults.preference);
    expect(loaded.settings.weather).toBe('fog');
    expect(loaded.settings.volume).toBe(1);
    expect(loaded.settings.muted).toBe(defaults.muted);
    expect(loaded.history).toEqual([trip(1)]);
  });

  it(`keeps only the last ${MAX_HISTORY} trips`, () => {
    let data = defaultSave();
    for (let n = 0; n < MAX_HISTORY + 20; n++) data = withTrip(data, trip(n));
    expect(data.history).toHaveLength(MAX_HISTORY);
    expect(data.history[0]?.id).toBe('20');
  });

  it('does not crash when storage is blocked', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadSave(blocked)).toEqual(defaultSave());
    expect(() => writeSave(blocked, defaultSave())).not.toThrow();
  });

  it('writes under one key with a version number', () => {
    const storage = new MemoryStorage();
    writeSave(storage, defaultSave());
    expect(JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}').version).toBe(SAVE_VERSION);
  });
});
