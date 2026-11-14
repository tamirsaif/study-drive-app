import { formatClock } from '../lib/format';
import { generateCity } from '../sim/city/generateCity';
import { createSession, type Session, type SessionState } from './session';

/**
 * Wires the session to the real browser: the city, localStorage, the clocks, a
 * background tick, and the tab title. Created once, on first use.
 */

const TICK_MS = 1000;
const APP_NAME = 'Road Trip';

let instance: Session | null = null;

export function appSession(): Session {
  if (instance) return instance;
  const params = new URLSearchParams(window.location.search);
  const speed = Number(params.get('speed'));
  instance = createSession({
    city: generateCity(params.get('seed') ?? '1'),
    storage: window.localStorage,
    now: () => performance.now(),
    wallClock: () => Date.now(),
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

/** "23:14 — Road Trip" while driving, so the time is visible from another tab. */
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
