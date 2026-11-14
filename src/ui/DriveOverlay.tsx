import { useStore } from 'zustand';
import { driveStore } from '../state/store';

const PHASE_LABELS = {
  cruising: 'Driving',
  finalLeg: 'Heading to parking',
  arriving: 'Arriving',
  parked: 'Parked',
} as const;

function clock(seconds: number): string {
  const total = Math.ceil(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * A minimal heads-up display until Phase 4 brings the real screens: time left, what
 * the car is doing, and a hint for the chase camera. Reads only from the store.
 */
export function DriveOverlay() {
  const status = useStore(driveStore);
  return (
    <div className="overlay">
      <div className="overlay-time">{clock(status.timeLeft)}</div>
      <div>
        {PHASE_LABELS[status.phase]} · {status.speedKmh.toFixed(0)} km/h
        {status.speedUp !== 1 && ` · ${status.speedUp}× speed`}
      </div>
      {status.arrivalError !== null && (
        <div>
          Parked {Math.abs(status.arrivalError).toFixed(1)} s{' '}
          {status.arrivalError <= 0 ? 'early' : 'late'} ✓
        </div>
      )}
      <div className="overlay-hint">
        Drag to look around · C: {status.cameraMode === 'driver' ? 'chase' : 'driver'} view
      </div>
    </div>
  );
}
