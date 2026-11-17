import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { formatDuration } from '../lib/format';
import type { RoutePreference } from '../sim/routing/randomWalk';
import { chooseCity, currentCity } from '../state/app';
import type { CityChoice } from '../state/cityPlanStorage';
import {
  MAX_MINUTES,
  MIN_MINUTES,
  TIME_OF_DAY,
  TRAFFIC,
  WEATHER,
  type TimeOfDay,
  type Traffic,
  type Weather,
} from '../state/persistence';
import { photoStore } from '../state/photos';
import type { Session } from '../state/session';
import { todayAndWeek } from '../state/totals';
import { cityThumbnails, type Thumbnails } from './cityThumbnails';

/**
 * The home screen: "Study Drive" over a collage of pictures from round the city, and
 * a Begin Now button. Beginning opens the setup on the same background: a big timer
 * dial first, then (scrolling down) the city, the time of day and the other options,
 * and a Start button that is always in reach. Settings save as you change them.
 */

const PRESETS = [25, 50, 60, 90, 120];
/** The +/− buttons and the dial move in steps of this many minutes. */
const STEP = 5;
/** Changing city reloads the page; this tells the next page to come back to the setup. */
const RESUME_KEY = 'studyDrive.resume';

const PREFERENCES: Array<[RoutePreference, string, string]> = [
  ['normal', 'Mixed', 'City streets and highway'],
  ['avoidHighways', 'City only', 'Stay off the highway'],
  ['preferHighways', 'Highway', 'Long, smooth stretches'],
];

const TIME_LABELS: Record<TimeOfDay, [string, string]> = {
  morning: ['Morning', 'Soft early light'],
  afternoon: ['Afternoon', 'Bright and clear'],
  sunset: ['Sunset', 'Golden hour'],
  night: ['Night', 'Neon and city lights'],
};

const TRAFFIC_LABELS: Record<Traffic, string> = {
  off: 'Empty roads',
  light: 'Light',
  heavy: 'Busy',
};
const WEATHER_LABELS: Record<Weather, string> = { clear: 'Clear', rain: 'Rain', fog: 'Fog' };

const CITY_CARDS: Array<{ choice: CityChoice; title: string; text: string }> = [
  { choice: 'bayside', title: 'Bayside', text: 'Beach, river and the Skyline Bridge' },
  { choice: 'random', title: 'Random city', text: 'A fresh grid of streets and a highway ring' },
  { choice: 'mine', title: 'My city', text: 'The map you designed in the editor' },
];

export function HomeScreen({ session }: { session: Session }) {
  const [stage, setStage] = useState<'landing' | 'setup'>(() =>
    readResume() ? 'setup' : 'landing',
  );
  return (
    <div className="home">
      <Collage dim={stage === 'setup'} />
      {stage === 'landing' ? (
        <Landing session={session} onBegin={() => setStage('setup')} />
      ) : (
        <Setup session={session} onHome={() => setStage('landing')} />
      )}
    </div>
  );
}

/** True (once) when the page was reloaded from the setup, e.g. to change city. */
function readResume(): boolean {
  try {
    const resume = window.sessionStorage.getItem(RESUME_KEY) !== null;
    window.sessionStorage.removeItem(RESUME_KEY);
    return resume;
  } catch {
    return false;
  }
}

/**
 * Pictures from round the city, scattered like photos on a table and drifting very
 * slowly. Until the engine has taken them, the live 3D view shows through instead.
 */
function Collage({ dim }: { dim: boolean }) {
  const { ready, gallery } = useStore(photoStore);
  return (
    <div className={`collage${ready ? ' ready' : ''}${dim ? ' dim' : ''}`} aria-hidden="true">
      <div className="collage-grid">
        {gallery.map((photo, i) => (
          <figure key={photo.url.slice(-24) + i} className={`photo photo-${i}`}>
            <img src={photo.url} alt="" />
          </figure>
        ))}
      </div>
      <div className="collage-shade" />
    </div>
  );
}

function Landing({ session, onBegin }: { session: Session; onBegin: () => void }) {
  const history = useStore(session.store, (s) => s.history);
  const [openedAt] = useState(() => Date.now());
  const { today, week } = todayAndWeek(history, openedAt);
  return (
    <main className="landing">
      <p className="landing-kicker">A calm drive for focused study</p>
      <h1 className="wordmark">Study Drive</h1>
      <p className="landing-lead">
        Set your study time and ride through the city. The car parks exactly when your time is up.
      </p>
      <button type="button" className="begin" onClick={onBegin} autoFocus>
        Begin now
      </button>
      {week.trips > 0 && (
        <p className="landing-stats">
          Today {formatDuration(today.seconds)} · This week {formatDuration(week.seconds)}
        </p>
      )}
      {import.meta.env.DEV && (
        // Dev tool: fly round the whole city without starting a drive.
        <a className="landing-explore" href="?explore">
          Explore the city (dev)
        </a>
      )}
    </main>
  );
}

function Setup({ session, onHome }: { session: Session; onHome: () => void }) {
  const settings = useStore(session.store, (s) => s.settings);
  const city = currentCity();
  const cityName =
    city.choice === 'bayside'
      ? 'Bayside'
      : city.choice === 'mine'
        ? (city.myCityName ?? 'My city')
        : 'Random city';

  // After a reload for a new city, come back to the city choices.
  useEffect(() => {
    if (city.choice && window.location.hash === '#city') {
      document.getElementById('city')?.scrollIntoView();
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, [city.choice]);

  const goTo = (id: string): void => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="setup-flow">
      <header className="setup-top">
        <button type="button" className="brand" onClick={onHome}>
          Study Drive
        </button>
      </header>

      <section className="step step-timer" id="timer">
        <h2 className="step-title">How long will you study?</h2>
        <TimerDial
          minutes={settings.minutes}
          onChange={(minutes) => session.updateSettings({ minutes })}
        />
        <button type="button" className="next" onClick={() => goTo('city')}>
          Choose your city
          <span aria-hidden="true">↓</span>
        </button>
      </section>

      <section className="step" id="city">
        <h2 className="step-title">Where do you want to drive?</h2>
        <CityPicker session={session} />
      </section>

      <section className="step" id="time">
        <h2 className="step-title">Time of day</h2>
        <TimeOfDayPicker session={session} />
      </section>

      <section className="step" id="more">
        <h2 className="step-title">The drive</h2>
        <MoreOptions session={session} />
      </section>

      <footer className="start-bar">
        <p className="start-summary">
          <strong>{formatDuration(settings.minutes * 60)}</strong>
          <span>
            {cityName} · {TIME_LABELS[settings.timeOfDay][0]} · {WEATHER_LABELS[settings.weather]}
          </span>
        </p>
        <button type="button" className="start-drive" onClick={() => session.startTrip()}>
          Start the drive
        </button>
      </footer>
    </div>
  );
}

/**
 * The study-time dial: drag round the ring (one full turn is three hours), use the
 * − and + buttons, the arrow keys, or a preset.
 */
function TimerDial({ minutes, onChange }: { minutes: number; onChange: (m: number) => void }) {
  const ring = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const [openedAt] = useState(() => Date.now());
  const set = (m: number): void =>
    onChange(Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(m / STEP) * STEP)));

  // Pointer angle round the dial (0 at the top, clockwise) → minutes.
  const fromPointer = (e: React.PointerEvent): void => {
    const box = ring.current?.getBoundingClientRect();
    if (!box) return;
    const x = e.clientX - (box.left + box.width / 2);
    const y = e.clientY - (box.top + box.height / 2);
    const turn = (Math.atan2(x, -y) / (Math.PI * 2) + 1) % 1;
    set(Math.max(MIN_MINUTES, turn * MAX_MINUTES));
  };

  const R = 120;
  const CIRC = 2 * Math.PI * R;
  const share = minutes / MAX_MINUTES;
  const knobAngle = share * Math.PI * 2;
  const knob = { x: 150 + Math.sin(knobAngle) * R, y: 150 - Math.cos(knobAngle) * R };
  const arrive = new Date(openedAt + minutes * 60_000).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

  return (
    <div className="timer">
      <div className="dial-row">
        <button
          type="button"
          className="round-button"
          aria-label={`${STEP} minutes less`}
          onClick={() => set(minutes - STEP)}
          disabled={minutes <= MIN_MINUTES}
        >
          −
        </button>
        <div className="dial">
          <svg
            ref={ring}
            viewBox="0 0 300 300"
            role="slider"
            tabIndex={0}
            aria-label="Study time in minutes"
            aria-valuemin={MIN_MINUTES}
            aria-valuemax={MAX_MINUTES}
            aria-valuenow={minutes}
            onPointerDown={(e) => {
              dragging.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              fromPointer(e);
            }}
            onPointerMove={(e) => dragging.current && fromPointer(e)}
            onPointerUp={() => (dragging.current = false)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(minutes + STEP);
              if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(minutes - STEP);
            }}
          >
            <defs>
              <linearGradient id="dial-gradient" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#7cc4ff" />
                <stop offset="1" stopColor="#b48cff" />
              </linearGradient>
            </defs>
            {/* Hour marks round the ring. */}
            {[0, 1, 2].map((h) => {
              const a = (h / 3) * Math.PI * 2;
              return (
                <line
                  key={h}
                  className="dial-mark"
                  x1={150 + Math.sin(a) * (R - 22)}
                  y1={150 - Math.cos(a) * (R - 22)}
                  x2={150 + Math.sin(a) * (R - 14)}
                  y2={150 - Math.cos(a) * (R - 14)}
                />
              );
            })}
            <circle className="dial-track" cx="150" cy="150" r={R} />
            <circle
              className="dial-fill"
              cx="150"
              cy="150"
              r={R}
              strokeDasharray={`${CIRC * share} ${CIRC}`}
              transform="rotate(-90 150 150)"
            />
            <circle className="dial-knob" cx={knob.x} cy={knob.y} r="13" />
          </svg>
          <div className="dial-readout">
            <span className="dial-number">{minutes}</span>
            <span className="dial-unit">minutes</span>
            <span className="dial-arrive">Park at {arrive}</span>
          </div>
        </div>
        <button
          type="button"
          className="round-button"
          aria-label={`${STEP} minutes more`}
          onClick={() => set(minutes + STEP)}
          disabled={minutes >= MAX_MINUTES}
        >
          +
        </button>
      </div>
      <div className="presets">
        {PRESETS.map((m) => (
          <button
            key={m}
            type="button"
            className={minutes === m ? 'pill selected' : 'pill'}
            onClick={() => set(m)}
          >
            {presetLabel(m)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** "25 min", "1 h", "1 h 30 min". */
function presetLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** The three cities, each with a little map of it, plus the map editor. */
function CityPicker({ session }: { session: Session }) {
  const info = currentCity();
  const [thumbs, setThumbs] = useState<Thumbnails>({});
  useEffect(() => cityThumbnails(session.city, info.choice, setThumbs), [session, info.choice]);
  const editorUrl = `${window.location.pathname}?editor`;

  const pick = (choice: CityChoice): void => {
    if (choice === info.choice) return;
    try {
      window.sessionStorage.setItem(RESUME_KEY, 'city');
    } catch {
      // Without session storage the page just opens on the home screen.
    }
    // The reloaded page scrolls back to the city choices.
    window.history.replaceState(null, '', '#city');
    chooseCity(choice);
  };

  return (
    <div className="card-grid cities">
      {CITY_CARDS.map(({ choice, title, text }) => {
        const disabled = choice === 'mine' && !info.myCityReady;
        const name = choice === 'mine' ? (info.myCityName ?? title) : title;
        return (
          <PictureCard
            key={choice}
            selected={info.choice === choice}
            disabled={disabled}
            image={thumbs[choice]}
            title={name}
            text={
              disabled
                ? info.myCityName
                  ? 'Fix the problems in the map editor first'
                  : 'Design one in the map editor'
                : text
            }
            onClick={() => pick(choice)}
          />
        );
      })}
      <a className="picture-card editor-card" href={editorUrl}>
        <span className="editor-plus" aria-hidden="true">
          ✎
        </span>
        <span className="card-text">
          <strong>{info.myCityName ? 'Edit my map' : 'Design a city'}</strong>
          <span>Lay out your own streets and landmarks</span>
        </span>
      </a>
    </div>
  );
}

function TimeOfDayPicker({ session }: { session: Session }) {
  const settings = useStore(session.store, (s) => s.settings);
  const pictures = useStore(photoStore, (s) => s.timeOfDay);
  const locked = session.fixedSettings.includes('timeOfDay');
  return (
    <div className="card-grid times">
      {TIME_OF_DAY.map((t) => (
        <PictureCard
          key={t}
          selected={settings.timeOfDay === t}
          disabled={locked && settings.timeOfDay !== t}
          image={pictures[t]}
          title={TIME_LABELS[t][0]}
          text={locked ? 'Set by this city' : TIME_LABELS[t][1]}
          onClick={() => session.updateSettings({ timeOfDay: t })}
        />
      ))}
    </div>
  );
}

/** Route, traffic and weather, and the features that are still being built. */
function MoreOptions({ session }: { session: Session }) {
  const settings = useStore(session.store, (s) => s.settings);
  return (
    <div className="options">
      <OptionRow label="Route">
        {PREFERENCES.map(([value, label, hint]) => (
          <button
            key={value}
            type="button"
            title={hint}
            className={settings.preference === value ? 'pill selected' : 'pill'}
            onClick={() => session.updateSettings({ preference: value })}
          >
            {label}
          </button>
        ))}
      </OptionRow>
      <OptionRow label="Traffic">
        {TRAFFIC.map((value) => (
          <button
            key={value}
            type="button"
            className={settings.traffic === value ? 'pill selected' : 'pill'}
            onClick={() => session.updateSettings({ traffic: value })}
          >
            {TRAFFIC_LABELS[value]}
          </button>
        ))}
      </OptionRow>
      <OptionRow label="Weather">
        {WEATHER.map((value) => (
          <button
            key={value}
            type="button"
            className={settings.weather === value ? 'pill selected' : 'pill'}
            onClick={() => session.updateSettings({ weather: value })}
          >
            {WEATHER_LABELS[value]}
          </button>
        ))}
      </OptionRow>
      <div className="soon-grid">
        <SoonCard title="Radio" text="Lo-fi, jazz and ambient stations" />
        <SoonCard title="Car sounds" text="Engine hum, rain on the roof, the turn signal" />
        <SoonCard title="Coffee breaks" text="Pull into a gas station between sessions" />
      </div>
    </div>
  );
}

function OptionRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="option-row">
      <span className="option-label">{label}</span>
      <div className="pills">{children}</div>
    </div>
  );
}

function SoonCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="soon-card">
      <strong>{title}</strong>
      <span>{text}</span>
      <em>Coming soon</em>
    </div>
  );
}

/** A big choice with a picture on top. While the picture is being made it shimmers. */
function PictureCard({
  selected,
  disabled = false,
  image,
  title,
  text,
  onClick,
}: {
  selected: boolean;
  disabled?: boolean;
  image: string | undefined;
  title: string;
  text: string;
  onClick: () => void;
}) {
  const style: CSSProperties | undefined = image ? { backgroundImage: `url(${image})` } : undefined;
  return (
    <button
      type="button"
      className={`picture-card${selected ? ' selected' : ''}`}
      disabled={disabled}
      aria-pressed={selected}
      onClick={onClick}
    >
      <span className={image ? 'card-picture' : 'card-picture loading'} style={style} />
      <span className="card-text">
        <strong>{title}</strong>
        <span>{text}</span>
      </span>
      {selected && (
        <span className="card-check" aria-hidden="true">
          ✓
        </span>
      )}
    </button>
  );
}
