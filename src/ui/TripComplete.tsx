import { useStore } from 'zustand';
import { formatDuration, formatKm } from '../lib/format';
import type { Account } from '../state/account/store';
import { MIN_SAVED_SECONDS, type Session } from '../state/session';
import { openPanel } from './account/panel';
import { RouteMap } from './RouteMap';

/** A trip report with the actual route and the time studied. */
export function TripComplete({ session, account }: { session: Session; account: Account | null }) {
  const summary = useStore(session.store, (s) => s.summary);
  if (!summary) return null;
  const settings = summary.settings;
  const percent = Math.min(
    100,
    Math.round((summary.studiedSeconds / (summary.plannedMinutes * 60)) * 100),
  );
  const onTime = summary.arrivalError !== null && Math.abs(summary.arrivalError) <= 2;
  const cityName = session.city.scenery ? 'Bayside' : 'City route';
  const routeName = { normal: 'Mixed', avoidHighways: 'City only', preferHighways: 'Highway' }[
    settings.preference
  ];

  return (
    <main className="screen complete">
      <article className="trip-report">
        <header className="trip-report-header">
          <div>
            <p className="report-brand">Study Drive</p>
            <h1>{summary.completed ? 'Trip complete' : 'Trip ended early'}</h1>
            <p className="lead">
              {summary.completed ? 'Your study session is finished.' : 'Every minute counts.'}
            </p>
          </div>
          <span className={`report-status ${summary.completed ? 'is-complete' : ''}`}>
            <span aria-hidden="true" />{' '}
            {onTime ? 'Parked on time' : summary.completed ? 'Session complete' : 'Ended early'}
          </span>
        </header>

        <div className="trip-report-grid">
          <div className="trip-report-details">
            <div className="report-focus report-panel">
              <h2>Focused study time</h2>
              <div className="report-focus-value">{formatDuration(summary.studiedSeconds)}</div>
              <div className="report-progress-label">
                <span>of {formatDuration(summary.plannedMinutes * 60)} planned</span>
                <strong>{percent}%</strong>
              </div>
              <div
                className="report-progress"
                role="progressbar"
                aria-label="Study session completion"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
              >
                <span style={{ width: `${percent}%` }} />
              </div>
            </div>
            <div className="report-panel report-distance">
              <h2>Distance driven</h2>
              <strong>{formatKm(summary.distanceMeters)}</strong>
              <span>{cityName}</span>
            </div>
            <div className="report-panel report-conditions">
              <h2>Drive settings</h2>
              <dl>
                <div>
                  <dt>Time</dt>
                  <dd>{settings.timeOfDay}</dd>
                </div>
                <div>
                  <dt>Weather</dt>
                  <dd>{settings.weather}</dd>
                </div>
                <div>
                  <dt>Route</dt>
                  <dd>{routeName}</dd>
                </div>
              </dl>
            </div>
            {account && summary.studiedSeconds >= MIN_SAVED_SECONDS && (
              <SaveStatus account={account} />
            )}
            <div className="report-actions">
              <button type="button" className="secondary" onClick={() => session.startBreak()}>
                5-minute break
              </button>
              <button type="button" className="start" onClick={() => session.backToSetup()}>
                New trip <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
          <section className="report-panel report-map-panel">
            <header className="report-map-heading">
              <h2>Your route</h2>
              <span>{cityName}</span>
            </header>
            <RouteMap city={session.city} path={summary.path} />
          </section>
        </div>
      </article>
    </main>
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
    <p className="save-status" role="status">
      {saveState === 'saved' ? '✓ Saved to your account. ' : 'Saving… '}
      <button type="button" className="link" onClick={() => openPanel('dashboard')}>
        See your dashboard
      </button>
    </p>
  );
}
