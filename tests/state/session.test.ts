import { describe, expect, it, vi } from 'vitest';
import { loadSave, SAVE_VERSION, STORAGE_KEY } from '../../src/state/persistence';
import { BREAK_SECONDS, createSession, type SessionDeps } from '../../src/state/session';
import { cityFor } from '../sim/cities';
import { FakeClock, MemoryStorage } from './fakes';

function setup(minutes = 5, onTripFinished?: SessionDeps['onTripFinished']) {
  const clock = new FakeClock();
  const storage = new MemoryStorage();
  const session = createSession({
    city: cityFor(1),
    storage,
    now: () => clock.ms,
    wallClock: () => 1_800_000_000_000 + clock.ms,
    onTripFinished,
  });
  session.updateSettings({ minutes });
  return { clock, storage, session };
}

/** Moves the clock forward, ticking once a second like the background timer. */
function run(clock: FakeClock, session: ReturnType<typeof setup>['session'], seconds: number) {
  for (let k = 0; k < seconds; k++) {
    clock.advance(1);
    session.tick();
  }
}

describe('session', () => {
  it('clears trip history saved by older versions, but keeps the settings', () => {
    const storage = new MemoryStorage();
    const trip = {
      id: '1',
      startedAt: 1,
      plannedMinutes: 25,
      studiedSeconds: 1500,
      distanceKm: 9,
      completed: true,
    };
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: SAVE_VERSION, settings: { minutes: 50 }, history: [trip] }),
    );
    const session = createSession({ city: cityFor(1), storage, now: () => 0, wallClock: () => 0 });
    expect(session.store.getState().settings.minutes).toBe(50);
    expect(loadSave(storage).history).toHaveLength(0);
  });

  it('goes from setup to driving to trip complete, and keeps no history', () => {
    const { clock, storage, session } = setup(5);
    expect(session.store.getState().screen).toBe('setup');
    session.startTrip();
    expect(session.store.getState().screen).toBe('driving');
    run(clock, session, 299);
    expect(session.store.getState().screen).toBe('driving');
    expect(session.store.getState().timeLeft).toBeCloseTo(1, 5);
    run(clock, session, 3);
    const state = session.store.getState();
    expect(state.screen).toBe('complete');
    expect(state.summary?.completed).toBe(true);
    expect(state.summary?.studiedSeconds).toBe(300);
    expect(Math.abs(state.summary?.arrivalError ?? 99)).toBeLessThanOrEqual(2);
    expect(state.summary?.path.length).toBeGreaterThan(10);
    // Each drive starts fresh: nothing about the trip is saved.
    expect(loadSave(storage).history).toHaveLength(0);
  });

  it('hands a finished drive on to be saved, but not one under a minute', () => {
    const clock = new FakeClock();
    const finished: unknown[] = [];
    const session = createSession({
      city: cityFor(1),
      storage: new MemoryStorage(),
      now: () => clock.ms,
      wallClock: () => 1_800_000_000_000 + clock.ms,
      onTripFinished: (drive) => finished.push(drive),
    });
    session.updateSettings({ minutes: 5, weather: 'rain' });
    session.startTrip();
    run(clock, session, 30);
    session.endTrip();
    expect(finished).toHaveLength(0);

    session.backToSetup();
    session.startTrip();
    run(clock, session, 302);
    expect(finished).toEqual([
      expect.objectContaining({
        startedAt: 1_800_000_000_000 + 30_000,
        plannedMinutes: 5,
        studiedSeconds: 300,
        completed: true,
        weather: 'rain',
      }),
    ]);
  });

  it('finishes a trip that ends while the tab is hidden', () => {
    // A hidden tab draws no frames: only the background tick runs, and it may be slow.
    const { clock, session } = setup(5);
    session.startTrip();
    session.tick();
    clock.advance(6 * 60); // the whole trip passes with no updates at all
    session.tick();
    expect(session.store.getState().screen).toBe('complete');
    expect(session.store.getState().summary?.completed).toBe(true);
  });

  it('does not count paused time, and the car waits while paused', () => {
    const { clock, session } = setup(5);
    session.startTrip();
    run(clock, session, 60);
    session.pause();
    const distance = session.trip()?.distance;
    run(clock, session, 120);
    expect(session.trip()?.distance).toBe(distance);
    expect(session.store.getState().timeLeft).toBeCloseTo(240, 5);
    session.resume();
    run(clock, session, 241);
    expect(session.store.getState().screen).toBe('complete');
    // 60 + 241 driving seconds; the 120 paused seconds didn't count.
    expect(session.store.getState().summary?.studiedSeconds).toBe(300);
  });

  it('completes once when background ticks are delayed across a pause and resume', () => {
    const onTripFinished = vi.fn();
    const { clock, session } = setup(5, onTripFinished);
    session.startTrip();
    clock.advance(60);
    session.pause();
    clock.advance(600);
    session.tick();
    expect(session.store.getState()).toMatchObject({
      screen: 'driving',
      paused: true,
      timeLeft: 240,
    });
    expect(onTripFinished).not.toHaveBeenCalled();

    session.resume();
    clock.advance(239);
    session.tick();
    expect(session.store.getState()).toMatchObject({ screen: 'driving', timeLeft: 1 });
    clock.advance(8);
    session.tick();
    session.tick();

    const { screen, summary } = session.store.getState();
    expect(screen).toBe('complete');
    expect(summary).toMatchObject({ completed: true, studiedSeconds: 300 });
    expect(summary?.arrivalError).not.toBeNull();
    expect(Math.abs(summary?.arrivalError ?? Infinity)).toBeLessThanOrEqual(2);
    expect(onTripFinished).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ completed: true, studiedSeconds: 300 }),
    );
  });

  it('ends a trip early with a partial summary', () => {
    const { clock, session } = setup(25);
    session.startTrip();
    run(clock, session, 90);
    session.endTrip();
    const state = session.store.getState();
    expect(state.screen).toBe('complete');
    expect(state.summary?.completed).toBe(false);
    expect(state.summary?.studiedSeconds).toBeCloseTo(90, 5);
  });

  it('reports the settings from the finished drive even if the next settings change', () => {
    const onTripFinished = vi.fn();
    const { clock, session } = setup(5, onTripFinished);
    session.updateSettings({ timeOfDay: 'night', weather: 'rain', preference: 'avoidHighways' });
    session.startTrip();
    session.updateSettings({ weather: 'clear' });
    run(clock, session, 61);
    session.endTrip();
    session.updateSettings({ timeOfDay: 'morning', preference: 'normal' });
    expect(session.store.getState().summary?.settings).toMatchObject({
      timeOfDay: 'night',
      weather: 'rain',
      preference: 'avoidHighways',
    });
    expect(onTripFinished).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ timeOfDay: 'night', weather: 'rain', route: 'avoidHighways' }),
    );
  });

  it('runs a five-minute break, then returns to setup', () => {
    const { clock, session } = setup(5);
    session.startBreak();
    expect(session.store.getState().screen).toBe('break');
    run(clock, session, BREAK_SECONDS - 1);
    expect(session.store.getState().screen).toBe('break');
    run(clock, session, 2);
    expect(session.store.getState().screen).toBe('setup');
  });

  it('remembers settings across reloads, keeping minutes in range', () => {
    const { storage, session } = setup(5);
    session.updateSettings({ minutes: 999, preference: 'avoidHighways' });
    const reloaded = createSession({
      city: cityFor(1),
      storage,
      now: () => 0,
      wallClock: () => 0,
    });
    expect(reloaded.store.getState().settings).toMatchObject({
      minutes: 180,
      preference: 'avoidHighways',
    });
  });

  it('lets a city fix a setting without overwriting your saved choice', () => {
    const clock = new FakeClock();
    const storage = new MemoryStorage();
    const mine = createSession({
      city: cityFor(1),
      storage,
      now: () => clock.ms,
      wallClock: () => 0,
    });
    mine.updateSettings({ timeOfDay: 'morning' });

    // A city that fixes the time of day: night is in effect, and the setup screen locks it.
    const bayside = createSession({
      city: cityFor(1),
      storage,
      now: () => clock.ms,
      wallClock: () => 0,
      look: 'neon',
      fixedSettings: { timeOfDay: 'night' },
    });
    expect(bayside.store.getState().settings.timeOfDay).toBe('night');
    expect(bayside.fixedSettings).toEqual(['timeOfDay']);
    expect(bayside.look).toBe('neon');
    bayside.updateSettings({ minutes: 50 });
    expect(bayside.store.getState().settings.timeOfDay).toBe('night');

    // Back in another city, your own morning is still there.
    expect(loadSave(storage).settings.timeOfDay).toBe('morning');
    expect(loadSave(storage).settings.minutes).toBe(50);
  });
});
