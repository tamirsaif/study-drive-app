import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { formatClock } from '../lib/format';
import type { Session } from '../state/session';
import { driveStore } from '../state/store';
import { FullMap } from './FullMap';

/** The controls fade out this long after the mouse stops moving (ms). */
const HIDE_AFTER = 3000;
/** "End trip" must be clicked twice within this time, so it's never ended by accident. */
const CONFIRM_FOR = 4000;

const PHASE_LABELS = {
  cruising: 'Driving',
  finalLeg: 'Heading to parking',
  arriving: 'Arriving',
  parked: 'Parked',
} as const;

/**
 * The controls while driving. Hidden by default so nothing distracts from studying;
 * moving the mouse brings them back. Shortcuts: Space pause, F fullscreen, M mute,
 * G map, C camera.
 */
export function DriveOverlay({ session }: { session: Session }) {
  const paused = useStore(session.store, (s) => s.paused);
  const settings = useStore(session.store, (s) => s.settings);
  const status = useStore(driveStore);
  const [visible, setVisible] = useState(true);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const hideTimer = useRef<number | undefined>(undefined);

  // Show on mouse movement, hide again after a few quiet seconds.
  useEffect(() => {
    const show = (): void => {
      setVisible(true);
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => setVisible(false), HIDE_AFTER);
    };
    show();
    window.addEventListener('mousemove', show);
    window.addEventListener('pointerdown', show);
    return () => {
      window.removeEventListener('mousemove', show);
      window.removeEventListener('pointerdown', show);
      window.clearTimeout(hideTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!confirmEnd) return;
    const timer = window.setTimeout(() => setConfirmEnd(false), CONFIRM_FOR);
    return () => window.clearTimeout(timer);
  }, [confirmEnd]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        session.togglePause();
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      } else if (e.key === 'm' || e.key === 'M') {
        session.updateSettings({ muted: !session.store.getState().settings.muted });
      } else if (e.key === 'g' || e.key === 'G') {
        setMapOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [session]);

  const shown = visible || paused;

  return (
    <>
      {mapOpen && <FullMap session={session} onClose={() => setMapOpen(false)} />}
      {paused && (
        <div className="paused">
          <div>Paused</div>
          <small>Press Space or Resume to continue</small>
        </div>
      )}
      <div className={shown ? 'overlay' : 'overlay hidden'}>
        <div className="overlay-time">{formatClock(status.timeLeft)}</div>
        <div className="overlay-status">
          {paused ? 'Paused' : `${PHASE_LABELS[status.phase]} · ${status.speedKmh.toFixed(0)} km/h`}
        </div>
        <div className="overlay-buttons">
          <button type="button" onClick={() => session.togglePause()}>
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            className={confirmEnd ? 'danger' : ''}
            onClick={() => (confirmEnd ? session.endTrip() : setConfirmEnd(true))}
          >
            {confirmEnd ? 'Really end?' : 'End trip'}
          </button>
          <button type="button" onClick={() => setMapOpen((open) => !open)}>
            {mapOpen ? 'Hide map' : 'Map'}
          </button>
          <button type="button" onClick={toggleFullscreen}>
            Fullscreen
          </button>
        </div>
        <label className="overlay-volume" title="Sound arrives in a later update">
          <button
            type="button"
            onClick={() => session.updateSettings({ muted: !settings.muted })}
            aria-label={settings.muted ? 'Unmute' : 'Mute'}
          >
            {settings.muted ? '🔇' : '🔊'}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={settings.volume}
            aria-label="Volume"
            onChange={(e) => session.updateSettings({ volume: Number(e.target.value) })}
          />
        </label>
        <div className="overlay-hint">
          Space pause · F fullscreen · M mute · G map · C{' '}
          {status.cameraMode === 'driver' ? 'chase' : 'driver'} view · drag to look around
        </div>
      </div>
    </>
  );
}

function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => undefined);
}
