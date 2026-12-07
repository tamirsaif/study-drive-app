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
      <h1>Hi, {user.name}</h1>
      <p className="lead">
        {stats.streak.current > 0
          ? `${stats.streak.current}-day streak${stats.streak.studiedToday ? '. Nice work today!' : '. Study today to keep it going.'}`
          : 'Finish a drive of 5 minutes or more to start a streak.'}
      </p>
      {error && <p className="form-error">{error}</p>}

      <div className="stats dash-stats">
        <Stat label="Today" value={formatDuration(stats.today.seconds)} />
        <Stat label="This week" value={formatDuration(stats.week.seconds)} />
        <Stat label="All time" value={formatDuration(stats.all.seconds)} />
        <Stat
          label="Streak"
          value={`${stats.streak.current} ${stats.streak.current === 1 ? 'day' : 'days'}`}
          note={`Best ${stats.streak.best}`}
        />
      </div>

      <h2>Last 7 days</h2>
      <WeekBars days={stats.days} />

      {stats.fav && (
        <>
          <h2>Your usual drive</h2>
          <FavouriteRow
            fav={stats.fav}
            onUse={() => {
              const { minutes, timeOfDay, weather, traffic, route } = stats.fav as Favourites;
              session.updateSettings({ minutes, timeOfDay, weather, traffic, preference: route });
              close();
            }}
          />
        </>
      )}

      <h2>Past drives</h2>
      {drivesLoading && drives.length === 0 ? (
        <p className="muted">Loading your drives…</p>
      ) : stats.recent.length === 0 ? (
        <p className="muted">No drives yet. Your first one will show up here.</p>
      ) : (
        <ul className="drive-list">
          {stats.recent.map((d) => (
            <DriveRow key={d.id} drive={d} />
          ))}
        </ul>
      )}
      <p className="muted small">
        {stats.all.drives} {stats.all.drives === 1 ? 'drive' : 'drives'} ·{' '}
        {formatKm(stats.all.km * 1000)} in all
      </p>
    </Modal>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {note && <div className="stat-note">{note}</div>}
    </div>
  );
}

/** One bar per day; heights are relative to the busiest day (at least an hour). */
function WeekBars({ days }: { days: Array<{ day: number; seconds: number }> }) {
  const top = Math.max(3600, ...days.map((d) => d.seconds));
  return (
    <div className="week-bars">
      {days.map(({ day, seconds }) => {
        const name = new Date(day).toLocaleDateString(undefined, { weekday: 'short' });
        const minutes = Math.round(seconds / 60);
        return (
          <div className="week-bar" key={day} title={`${name}: ${formatDuration(seconds)}`}>
            <span className="week-bar-value">{minutes > 0 ? `${minutes}m` : ''}</span>
            <span className="week-bar-track">
              <span className="week-bar-fill" style={{ height: `${(seconds / top) * 100}%` }} />
            </span>
            <span className="week-bar-day">{name}</span>
          </div>
        );
      })}
    </div>
  );
}

function FavouriteRow({ fav, onUse }: { fav: Favourites; onUse: () => void }) {
  return (
    <div className="favourite">
      <span>
        {formatDuration(fav.minutes * 60)} · {TIME_NAMES[fav.timeOfDay]} ·{' '}
        {WEATHER_NAMES[fav.weather]} · {TRAFFIC_NAMES[fav.traffic]} traffic ·{' '}
        {ROUTE_NAMES[fav.route]}
      </span>
      <button type="button" className="secondary small-button" onClick={onUse}>
        Use these
      </button>
    </div>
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
    <li className="drive-row">
      <span className="drive-when">{when}</span>
      <span>
        {formatDuration(drive.studiedSeconds)} · {formatKm(drive.distanceKm * 1000)} ·{' '}
        {CITY_NAMES[drive.city] ?? drive.city}
      </span>
      <span className={drive.completed ? 'drive-done' : 'drive-early'}>
        {drive.completed ? 'Parked on time' : 'Ended early'}
      </span>
    </li>
  );
}
