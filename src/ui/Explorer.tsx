import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { LANDMARK_INFO } from '../sim/city/landmarks';
import type { Vec2 } from '../sim/geometry';
import { CityMap, type MapView } from '../render/cityMap';
import { photoSpots } from '../render/photoSpots';
import { appSession, chooseCity, currentCity } from '../state/app';
import type { CityChoice } from '../state/cityPlanStorage';
import { exploreStore, flyTo } from '../state/explore';
import { TIME_OF_DAY, WEATHER, type TimeOfDay, type Weather } from '../state/persistence';
import { Scene } from './Scene';

/** The frame budget from docs/PLAN.md, for colouring the readout. */
const CALL_BUDGET = 150;
const TRIANGLE_BUDGET = 500_000;

interface Place {
  label: string;
  /** Eye point, height and the way to look. */
  eye: Vec2;
  height: number;
  look: { heading: number; pitch: number };
}

/**
 * The explorer (?explore): the whole city with no trip running. Fly round it freely,
 * jump to places from the list or by clicking the little map, and change the time of
 * day and weather, to see what the city holds and find things to fix.
 */
export function Explorer() {
  const session = appSession();
  const city = session.city;
  const places = useMemo(() => placesIn(city), [city]);
  return (
    <>
      <Scene session={session} mode="explore" />
      <aside className="explorer">
        <header className="explorer-head">
          <strong>Explorer</strong>
          <a href={window.location.pathname}>Back to Study Drive</a>
        </header>
        <Controls />
        <MiniMap />
        <section>
          <h3>Go to</h3>
          <div className="explorer-places">
            {places.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => flyTo(p.eye.x, p.eye.y, p.height, p.look)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </section>
        <Readout />
        <p className="explorer-help">
          <kbd>W</kbd>
          <kbd>A</kbd>
          <kbd>S</kbd>
          <kbd>D</kbd> or arrows to move · <kbd>Q</kbd>/<kbd>E</kbd> down/up · drag to look · scroll
          to glide · <kbd>Shift</kbd> faster · <kbd>Alt</kbd> slower
        </p>
      </aside>
    </>
  );
}

function Controls() {
  const timeOfDay = useStore(exploreStore, (s) => s.timeOfDay);
  const weather = useStore(exploreStore, (s) => s.weather);
  const people = useStore(exploreStore, (s) => s.people);
  const camera = useStore(exploreStore, (s) => s.camera);
  const choice = currentCity().choice;
  const fly = (height: number, pitch: number): void =>
    flyTo(camera.x, camera.y, height, { heading: camera.heading, pitch });
  return (
    <section className="explorer-controls">
      <label>
        City
        <select
          value={choice}
          onChange={(e) => chooseCity(e.target.value as CityChoice)}
          aria-label="City"
        >
          <option value="bayside">Bayside</option>
          <option value="random">Random city</option>
          {currentCity().myCityReady && <option value="mine">My city</option>}
        </select>
      </label>
      <label>
        Time
        <select
          value={timeOfDay}
          onChange={(e) => exploreStore.setState({ timeOfDay: e.target.value as TimeOfDay })}
        >
          {TIME_OF_DAY.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      <label>
        Weather
        <select
          value={weather}
          onChange={(e) => exploreStore.setState({ weather: e.target.value as Weather })}
        >
          {WEATHER.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      </label>
      <label className="explorer-check">
        <input
          type="checkbox"
          checked={people}
          onChange={(e) => exploreStore.setState({ people: e.target.checked })}
        />
        People
      </label>
      <div className="explorer-heights">
        <button type="button" onClick={() => fly(1.7, 0)}>
          Street
        </button>
        <button type="button" onClick={() => fly(35, -0.35)}>
          Rooftops
        </button>
        <button type="button" onClick={() => fly(650, -1.45)}>
          Overview
        </button>
      </div>
    </section>
  );
}

/** The whole city from above, with the camera on it. Click to fly there. */
function MiniMap() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const city = appSession().city;
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const map = new CityMap(city, { satellite: true });
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
    const view: MapView = map.fit(canvas.width, canvas.height);
    const draw = (): void => {
      const { camera } = exploreStore.getState();
      map.draw(ctx, canvas.width, canvas.height, view, null);
      // The camera: a dot with a short line the way it looks.
      const k = view.zoom;
      const x = canvas.width / 2 + (camera.x - view.center.x) * k;
      const y = canvas.height / 2 - (camera.y - view.center.y) * k;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.strokeStyle = '#ffd36b';
      ctx.fillStyle = '#ffd36b';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(camera.heading) * 12 * dpr, y - Math.sin(camera.heading) * 12 * dpr);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 4 * dpr, 0, Math.PI * 2);
      ctx.fill();
    };
    draw();
    const unsubscribe = exploreStore.subscribe((s, before) => {
      if (s.camera !== before.camera) draw();
    });
    const onClick = (e: MouseEvent): void => {
      const rect = canvas.getBoundingClientRect();
      const p = map.toWorld(
        view,
        canvas.width,
        canvas.height,
        (e.clientX - rect.left) * dpr,
        (e.clientY - rect.top) * dpr,
      );
      const { camera } = exploreStore.getState();
      flyTo(p.x, p.y, Math.min(camera.height, 120));
    };
    canvas.addEventListener('click', onClick);
    return () => {
      unsubscribe();
      canvas.removeEventListener('click', onClick);
    };
  }, [city]);
  return <canvas ref={canvasRef} className="explorer-map" title="Click to fly there" />;
}

function Readout() {
  const camera = useStore(exploreStore, (s) => s.camera);
  const calls = useStore(exploreStore, (s) => s.calls);
  const triangles = useStore(exploreStore, (s) => s.triangles);
  const [copied, setCopied] = useState(false);
  const where = `${camera.x.toFixed(0)}, ${camera.y.toFixed(0)} · ${camera.height.toFixed(1)} m up`;
  return (
    <section className="explorer-readout">
      <div>
        <span>Position</span>
        <button
          type="button"
          className="explorer-copy"
          title="Copy, to describe a spot to fix"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(where)
              .then(() => setCopied(true))
              .catch(() => undefined);
            window.setTimeout(() => setCopied(false), 1200);
          }}
        >
          {copied ? 'Copied' : where}
        </button>
      </div>
      <div>
        <span>Draw calls</span>
        <b className={calls > CALL_BUDGET ? 'over' : ''}>{calls}</b>
      </div>
      <div>
        <span>Triangles</span>
        <b className={triangles > TRIANGLE_BUDGET ? 'over' : ''}>
          {(triangles / 1000).toFixed(0)}k
        </b>
      </div>
    </section>
  );
}

/** Downtown, the landmarks and the home screen's viewpoints. */
function placesIn(city: ReturnType<typeof appSession>['city']): Place[] {
  const places: Place[] = [];
  const downtown = city.blocks.filter((b) => b.district === 'downtown');
  if (downtown.length > 0) {
    const cx = downtown.reduce((s, b) => s + (b.lot.minX + b.lot.maxX) / 2, 0) / downtown.length;
    const cy = downtown.reduce((s, b) => s + (b.lot.minY + b.lot.maxY) / 2, 0) / downtown.length;
    places.push({
      label: 'Downtown',
      eye: { x: cx, y: cy - 160 },
      height: 70,
      look: { heading: Math.PI / 2, pitch: -0.3 },
    });
  }
  const seen = new Map<string, number>();
  for (const l of city.landmarks) {
    const base = LANDMARK_INFO[l.kind].label;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const reach = Math.max(l.size.x, l.size.y) + 40;
    places.push({
      label: n > 1 ? `${base} ${n}` : base,
      eye: { x: l.center.x, y: l.center.y - reach },
      height: Math.max(25, l.height * 0.6),
      look: { heading: Math.PI / 2, pitch: -0.25 },
    });
  }
  photoSpots(city).forEach((spot, i) => {
    const dx = spot.target.x - spot.eye.x;
    const dy = spot.target.y - spot.eye.y;
    places.push({
      label: `View ${i + 1}: ${spot.subject}`,
      eye: spot.eye,
      height: spot.eyeHeight,
      look: {
        heading: Math.atan2(dy, dx),
        pitch: Math.atan2(spot.targetHeight - spot.eyeHeight, Math.hypot(dx, dy)),
      },
    });
  });
  return places;
}
