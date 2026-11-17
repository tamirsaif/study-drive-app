import { useState } from 'react';
import { useStore } from 'zustand';
import { formatDuration } from '../lib/format';
import type { RoutePreference } from '../sim/routing/randomWalk';
import {
  type TimeOfDay,
  type Traffic,
  type Weather,
  MAX_MINUTES,
  MIN_MINUTES,
  RADIO,
  TIME_OF_DAY,
  TRAFFIC,
  WEATHER,
} from '../state/persistence';
import { chooseCity, currentCity } from '../state/app';
import type { Session } from '../state/session';
import { todayAndWeek } from '../state/totals';

const PRESETS = [25, 50, 60, 90];

const PREFERENCES: Array<[RoutePreference, string]> = [
  ['normal', 'Normal'],
  ['avoidHighways', 'Avoid highways'],
  ['preferHighways', 'Prefer highways'],
];

const LABELS: Record<string, string> = {
  off: 'Off',
  light: 'Light',
  heavy: 'Heavy',
  clear: 'Clear',
  rain: 'Rain',
  fog: 'Fog',
  morning: 'Morning',
  afternoon: 'Afternoon',
  sunset: 'Sunset',
  night: 'Night',
  lofi: 'Lo-fi',
  jazz: 'Jazz',
  ambient: 'Ambient',
};

/**
 * Pick a study length and how the drive should feel, then start. Settings are saved
 * as you change them. Options for features that aren't built yet are shown but greyed
 * out, marked "coming soon".
 */
export function SetupScreen({ session }: { session: Session }) {
  const settings = useStore(session.store, (s) => s.settings);
  const history = useStore(session.store, (s) => s.history);
  const [custom, setCustom] = useState(String(settings.minutes));
  // Read the clock once when the screen opens; rendering must not depend on it changing.
  const [openedAt] = useState(() => Date.now());
  const today = todayAndWeek(history, openedAt).today;
  const isPreset = PRESETS.includes(settings.minutes);

  const setMinutes = (minutes: number): void => {
    session.updateSettings({ minutes });
    setCustom(String(minutes));
  };

  return (
    <div className="screen setup">
      <div className="card">
        <h1>Road Trip Study</h1>
        <p className="lead">Study while the car drives. It parks when your time is up.</p>

        <section>
          <h2>How long?</h2>
          <div className="choices">
            {PRESETS.map((m) => (
              <button
                key={m}
                type="button"
                className={settings.minutes === m ? 'choice selected' : 'choice'}
                onClick={() => setMinutes(m)}
              >
                {m} min
              </button>
            ))}
            <label className={isPreset ? 'custom' : 'custom selected'}>
              <input
                type="number"
                min={MIN_MINUTES}
                max={MAX_MINUTES}
                value={custom}
                aria-label="Custom minutes"
                onChange={(e) => setCustom(e.target.value)}
                onBlur={() => setMinutes(Number(custom))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setMinutes(Number(custom));
                }}
              />
              min
            </label>
          </div>
        </section>

        <section>
          <h2>Route</h2>
          <div className="choices">
            {PREFERENCES.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={settings.preference === value ? 'choice selected' : 'choice'}
                onClick={() => session.updateSettings({ preference: value })}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        <CityChoice />

        <section className="later">
          <Select
            label="Traffic"
            value={settings.traffic}
            options={TRAFFIC}
            onChange={(traffic: Traffic) => session.updateSettings({ traffic })}
          />
          <Select
            label="Weather"
            value={settings.weather}
            options={WEATHER}
            onChange={(weather: Weather) => session.updateSettings({ weather })}
          />
          {session.fixedSettings.includes('timeOfDay') ? (
            // This city is built for one time of day (Bayside is a night city).
            <LockedSelect label="Time of day" value={settings.timeOfDay} note="night city" />
          ) : (
            <Select
              label="Time of day"
              value={settings.timeOfDay}
              options={TIME_OF_DAY}
              onChange={(timeOfDay: TimeOfDay) => session.updateSettings({ timeOfDay })}
            />
          )}
          <SoonSelect label="Radio" value={settings.radio} options={RADIO} />
        </section>

        <button type="button" className="start" onClick={() => session.startTrip()}>
          Start {settings.minutes}-minute trip
        </button>
        {today.trips > 0 && (
          <p className="today">
            Today: {formatDuration(today.seconds)} studied over {today.trips}{' '}
            {today.trips === 1 ? 'trip' : 'trips'}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Random city, the ready-made Bayside, or the one you designed in the map editor, plus
 * a link to the editor.
 */
function CityChoice() {
  const info = currentCity();
  const editorUrl = `${window.location.pathname}?editor`;
  return (
    <section>
      <h2>City</h2>
      <div className="choices">
        <button
          type="button"
          className={info.choice === 'random' ? 'choice selected' : 'choice'}
          onClick={() => info.choice !== 'random' && chooseCity('random')}
        >
          Random city
        </button>
        <button
          type="button"
          className={info.choice === 'bayside' ? 'choice selected' : 'choice'}
          title="A ready-made night city: beach, river, the Skyline Bridge"
          onClick={() => info.choice !== 'bayside' && chooseCity('bayside')}
        >
          Bayside
        </button>
        <button
          type="button"
          className={info.choice === 'mine' ? 'choice selected' : 'choice'}
          disabled={!info.myCityReady}
          title={
            info.myCityName && !info.myCityReady
              ? 'Your city has problems to fix in the map editor first'
              : undefined
          }
          onClick={() => info.choice !== 'mine' && chooseCity('mine')}
        >
          {info.myCityName ?? 'My city'}
        </button>
        <a className="choice editor-link" href={editorUrl}>
          {info.myCityName ? 'Edit map' : 'Design a city'}
        </a>
      </div>
    </section>
  );
}

/** A drop-down setting; the preview behind the screen updates as it changes. */
function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="setting">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {LABELS[o] ?? o}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A setting the chosen city decides for itself: shown, but not changeable. */
function LockedSelect({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <label className="soon">
      <span>
        {label} <em>{note}</em>
      </span>
      <select value={value} disabled>
        <option value={value}>{LABELS[value] ?? value}</option>
      </select>
    </label>
  );
}

/** A setting for a feature that's still being built: visible, but not changeable yet. */
function SoonSelect({
  label,
  value,
  options,
}: {
  label: string;
  value: string;
  options: readonly string[];
}) {
  return (
    <label className="soon">
      <span>
        {label} <em>coming soon</em>
      </span>
      <select value={value} disabled>
        {options.map((o) => (
          <option key={o} value={o}>
            {LABELS[o] ?? o}
          </option>
        ))}
      </select>
    </label>
  );
}
