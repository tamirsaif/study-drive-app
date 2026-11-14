import { useState } from 'react';
import { useStore } from 'zustand';
import { formatDuration, formatKm } from '../lib/format';
import type { Session } from '../state/session';
import { todayAndWeek } from '../state/totals';
import { RouteMap } from './RouteMap';

/** What you did: time studied, distance, the route, and totals for today and this week. */
export function TripComplete({ session }: { session: Session }) {
  const summary = useStore(session.store, (s) => s.summary);
  const history = useStore(session.store, (s) => s.history);
  // Read the clock once when the screen opens; rendering must not depend on it changing.
  const [openedAt] = useState(() => Date.now());
  if (!summary) return null;
  const { today, week } = todayAndWeek(history, openedAt);

  return (
    <div className="screen complete">
      <div className="card">
        <h1>{summary.completed ? 'Trip complete' : 'Trip ended early'}</h1>
        <p className="lead">
          {summary.completed
            ? 'Parked right on time. Nice work.'
            : 'Every minute counts. It’s saved to your totals.'}
        </p>
        <div className="stats">
          <Stat label="Studied" value={formatDuration(summary.studiedSeconds)} />
          <Stat label="Driven" value={formatKm(summary.distanceMeters)} />
        </div>
        <RouteMap city={session.city} path={summary.path} />
        <div className="stats small">
          <Stat
            label="Today"
            value={`${formatDuration(today.seconds)} · ${today.trips} ${today.trips === 1 ? 'trip' : 'trips'}`}
          />
          <Stat
            label="This week"
            value={`${formatDuration(week.seconds)} · ${week.trips} ${week.trips === 1 ? 'trip' : 'trips'}`}
          />
        </div>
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
