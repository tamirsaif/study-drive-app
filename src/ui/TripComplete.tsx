import { useStore } from 'zustand';
import { formatDuration, formatKm } from '../lib/format';
import type { Account } from '../state/account/store';
import { MIN_SAVED_SECONDS, type Session } from '../state/session';
import { openPanel } from './account/panel';
import { RouteMap } from './RouteMap';

/**
 * What you did on this drive: time studied, distance and the route, and whether it
 * was saved to your account.
 */
export function TripComplete({ session, account }: { session: Session; account: Account | null }) {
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
        {account && summary.studiedSeconds >= MIN_SAVED_SECONDS && <SaveStatus account={account} />}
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

/** "Saved to your account", or a nudge to sign in so this drive is kept. */
function SaveStatus({ account }: { account: Account }) {
  const { status, saveState } = useStore(account.store);
  if (status !== 'signedIn') {
    return (
      <p className="save-status">
        <button type="button" className="link" onClick={() => openPanel('signIn')}>
          Sign in
        </button>{' '}
        to save this drive to your dashboard.
      </p>
    );
  }
  if (saveState === 'failed') {
    return (
      <p className="save-status failed">
        Couldn’t save this drive.{' '}
        <button type="button" className="link" onClick={() => void account.retrySave()}>
          Try again
        </button>
      </p>
    );
  }
  return (
    <p className="save-status">
      {saveState === 'saved' ? '✓ Saved to your account. ' : 'Saving… '}
      <button type="button" className="link" onClick={() => openPanel('dashboard')}>
        See your dashboard
      </button>
    </p>
  );
}
