import { useStore } from 'zustand';
import { formatDuration, formatKm } from '../lib/format';
import type { Session } from '../state/session';
import { RouteMap } from './RouteMap';

/** What you did on this drive: time studied, distance and the route. Nothing is kept. */
export function TripComplete({ session }: { session: Session }) {
  const summary = useStore(session.store, (s) => s.summary);
  if (!summary) return null;

  return (
    <div className="screen complete">
      <div className="card">
        <h1>{summary.completed ? 'Trip complete' : 'Trip ended early'}</h1>
        <p className="lead">
          {summary.completed ? 'Parked right on time. Nice work.' : 'Every minute counts.'}
        </p>
        <div className="stats">
          <Stat label="Studied" value={formatDuration(summary.studiedSeconds)} />
          <Stat label="Driven" value={formatKm(summary.distanceMeters)} />
        </div>
        <RouteMap city={session.city} path={summary.path} />
        <div className="actions">
          <button type="button" className="start" onClick={() => session.backToSetup()}>
            New trip
          </button>
          <button type="button" className="secondary" onClick={() => session.startBreak()}>
            5-minute break
          </button>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}
