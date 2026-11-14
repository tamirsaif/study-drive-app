import { useStore } from 'zustand';
import { formatClock } from '../lib/format';
import type { Session } from '../state/session';

/** A quiet five-minute countdown. When it ends, you're back at setup. */
export function BreakScreen({ session }: { session: Session }) {
  const timeLeft = useStore(session.store, (s) => s.timeLeft);
  return (
    <div className="screen break">
      <div className="card center">
        <h1>Take a break</h1>
        <p className="lead">Stretch, drink some water, look out a window.</p>
        <div className="break-time">{formatClock(timeLeft)}</div>
        <button type="button" className="secondary" onClick={() => session.backToSetup()}>
          Skip break
        </button>
      </div>
    </div>
  );
}
