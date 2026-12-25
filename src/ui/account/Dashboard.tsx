import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { formatDuration, formatKm } from '../../lib/format';
import { newestFirst, type DriveRecord } from '../../state/account/drives';
import {
  favourites,
  lastDays,
  startOfDay,
  startOfWeek,
  streaks,
  totalsSince,
  type Favourites,
} from '../../state/account/stats';
import type { Account } from '../../state/account/store';
import type { Session } from '../../state/session';
import { Modal } from './AuthDialog';
import { openPanel } from './panel';

/**
 * Your dashboard: study time today, this week and in all, your streak, the last seven
 * days, the settings you use most and a list of past drives.
 */

const SHOWN_DRIVES = 30;
const CITY_NAMES: Record<string, string> = {
  bayside: 'Bayside',
  random: 'Random city',
  mine: 'My city',
};
const TIME_NAMES: Record<string, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  sunset: 'Sunset',
  night: 'Night',
};
const WEATHER_NAMES: Record<string, string> = { clear: 'Clear', rain: 'Rain', fog: 'Fog' };
const TRAFFIC_NAMES: Record<string, string> = { off: 'Empty roads', light: 'Light', heavy: 'Busy' };
const ROUTE_NAMES: Record<string, string> = {
  normal: 'Mixed',
  avoidHighways: 'City only',
  preferHighways: 'Highway',
};

export function Dashboard({ account, session }: { account: Account; session: Session }) {
  const { user, drives, drivesLoading, error } = useStore(account.store);
  // Fresh numbers each time it opens (another device may have added drives).
  useEffect(() => void account.reloadDrives(), [account]);

  // The moment the dashboard opened: "today" and "this week" count from it.
  const [now] = useState(() => Date.now());
  const stats = useMemo(
    () => ({
      today: totalsSince(drives, startOfDay(now)),
      week: totalsSince(drives, startOfWeek(now)),
      all: totalsSince(drives, 0),
      streak: streaks(drives, now),
      days: lastDays(drives, now),
      fav: favourites(drives),
      recent: newestFirst(drives).slice(0, SHOWN_DRIVES),
    }),
    [drives, now],
  );
  if (!user) return null;
  const close = () => openPanel(null);

  return (
    <Modal onClose={close} label="My dashboard" wide>
      <div className="study-dashboard">
        <header className="dashboard-heading">
          <div>
            <h1>Study dashboard</h1>
            <p className="lead">Welcome back, {user.name}.</p>
          </div>
          <span className="dashboard-period">
            {new Date(now).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
          </span>
        </header>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dashboard-metrics">
          <Stat
            label="Today"
            value={formatDuration(stats.today.seconds)}
            note={driveCount(stats.today.drives)}
          />
          <Stat
            label="This week"
            value={formatDuration(stats.week.seconds)}
            note={driveCount(stats.week.drives)}
          />
          <Stat
            label="All time"
            value={formatDuration(stats.all.seconds)}
            note={driveCount(stats.all.drives)}
          />
          <Stat
            label="Current streak"
            value={`${stats.streak.current} ${stats.streak.current === 1 ? 'day' : 'days'}`}
            note={`Best: ${stats.streak.best} ${stats.streak.best === 1 ? 'day' : 'days'}`}
            highlight
          />
        </div>

        <div className="dashboard-insights">
          <section className="report-panel dashboard-activity">
            <header className="dashboard-section-heading">
              <div>
                <h2>Study activity</h2>
                <p>Last 7 days</p>
              </div>
              <strong>{formatDuration(stats.days.reduce((sum, d) => sum + d.seconds, 0))}</strong>
            </header>
            <WeekBars days={stats.days} />
          </section>
          <section className="report-panel dashboard-usual">
            <header className="dashboard-section-heading">
              <h2>Your usual drive</h2>
            </header>
            {stats.fav ? (
              <FavouriteRow
                fav={stats.fav}
                onUse={() => {
                  const { minutes, timeOfDay, weather, traffic, route } = stats.fav as Favourites;
                  session.updateSettings({
                    minutes,
                    timeOfDay,
                    weather,
                    traffic,
                    preference: route,
                  });
                  close();
                }}
              />
            ) : (
              <p className="dashboard-empty-copy">
                Complete a study drive to see your most-used settings here.
              </p>
            )}
          </section>
        </div>

        <section className="report-panel dashboard-history">
          <header className="dashboard-section-heading">
            <div>
              <h2>Past drives</h2>
              <p>
                {driveCount(stats.all.drives)} · {formatKm(stats.all.km * 1000)} total
              </p>
            </div>
            {stats.all.drives > SHOWN_DRIVES && (
              <span className="dashboard-period">Latest {SHOWN_DRIVES}</span>
            )}
          </header>
          {drivesLoading && drives.length === 0 ? (
            <p className="dashboard-empty-copy" role="status">
              Loading your drives…
            </p>
          ) : stats.recent.length === 0 ? (
            <div className="dashboard-empty">
              <strong>No drives yet</strong>
              <p>Your completed study sessions will appear here.</p>
              <button type="button" className="secondary small-button" onClick={close}>
                Back to Study Drive
              </button>
            </div>
          ) : (
            <div className="drive-table-wrap">
              <table className="drive-table">
                <thead>
                  <tr>
                    <th scope="col">Session</th>
                    <th scope="col">Study time</th>
                    <th scope="col">Distance</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.recent.map((d) => (
                    <DriveRow key={d.id} drive={d} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <p className="dashboard-streak-note">
          {stats.streak.studiedToday
            ? 'Today counts toward your streak.'
            : 'Study for at least 5 minutes in a day to keep your streak going.'}
        </p>
      </div>
    </Modal>
  );
}

function driveCount(n: number): string {
  return `${n} ${n === 1 ? 'drive' : 'drives'}`;
}

function Stat({
  label,
  value,
  note,
  highlight = false,
}: {
  label: string;
  value: string;
  note: string;
  highlight?: boolean;
}) {
  return (
    <div className={`report-panel dashboard-metric${highlight ? ' metric-highlight' : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}

/** Chart ticks stay in minutes/hours and the vertical scale reflects the actual data. */
function WeekBars({ days }: { days: Array<{ day: number; seconds: number }> }) {
  const max = Math.max(3600, ...days.map((d) => d.seconds));
  const step = Math.ceil(max / 4 / 900) * 900;
  const top = step * 4;
  const ticks = [top, top - step, top - step * 2, step, 0];
  return (
    <div
      className="study-chart"
      role="group"
      aria-label="Study time for each of the last seven days"
    >
      <div className="chart-axis" aria-hidden="true">
        {ticks.map((tick) => (
          <span key={tick}>
            {tick === 0 ? '0' : tick % 3600 === 0 ? `${tick / 3600}h` : `${tick / 60}m`}
          </span>
        ))}
      </div>
      <div className="chart-main">
        <div className="chart-plot">
          <div className="chart-gridlines" aria-hidden="true">
            {ticks.map((tick) => (
              <i key={tick} />
            ))}
          </div>
          {days.map(({ day, seconds }, i) => {
            const name = new Date(day).toLocaleDateString(undefined, { weekday: 'short' });
            return (
              <div
                className="chart-column"
                key={day}
                title={`${name}: ${formatDuration(seconds)}`}
                role="img"
                aria-label={`${name}: ${formatDuration(seconds)}`}
              >
                <div
                  className={`chart-bar${i === days.length - 1 ? ' chart-today' : ''}`}
                  style={{
                    height: `${(seconds / top) * 100}%`,
                    minHeight: seconds > 0 ? '2px' : 0,
                  }}
                />
              </div>
            );
          })}
        </div>
        <div className="chart-labels">
          {days.map(({ day }, i) => (
            <span className={i === days.length - 1 ? 'chart-today-label' : ''} key={day}>
              {new Date(day).toLocaleDateString(undefined, { weekday: 'short' })}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function FavouriteRow({ fav, onUse }: { fav: Favourites; onUse: () => void }) {
  return (
    <>
      <strong className="usual-duration">{formatDuration(fav.minutes * 60)}</strong>
      <dl className="usual-settings">
        <div>
          <dt>Time of day</dt>
          <dd>{TIME_NAMES[fav.timeOfDay]}</dd>
        </div>
        <div>
          <dt>Weather</dt>
          <dd>{WEATHER_NAMES[fav.weather]}</dd>
        </div>
        <div>
          <dt>Traffic</dt>
          <dd>{TRAFFIC_NAMES[fav.traffic]}</dd>
        </div>
        <div>
          <dt>Route</dt>
          <dd>{ROUTE_NAMES[fav.route]}</dd>
        </div>
      </dl>
      <button type="button" className="secondary small-button usual-action" onClick={onUse}>
        Use these settings <span aria-hidden="true">→</span>
      </button>
    </>
  );
}

function DriveRow({ drive }: { drive: DriveRecord }) {
  const when = new Date(drive.startedAt).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
  return (
    <tr>
      <td>
        <strong>{CITY_NAMES[drive.city] ?? drive.city}</strong>
        <small>{when}</small>
      </td>
      <td>{formatDuration(drive.studiedSeconds)}</td>
      <td>{formatKm(drive.distanceKm * 1000)}</td>
      <td>
        <span className={`drive-status ${drive.completed ? 'drive-done' : 'drive-early'}`}>
          <i aria-hidden="true" />
          {drive.completed ? 'Completed' : 'Ended early'}
        </span>
      </td>
    </tr>
  );
}
