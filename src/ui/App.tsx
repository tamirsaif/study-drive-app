import { useEffect, useRef, useState } from 'react';
import { SceneRenderer, type DriveOptions } from '../render/scene';
import { ROUTE_PREFERENCES, type RoutePreference } from '../sim/routing/randomWalk';
import { DebugMap } from './DebugMap';
import { DriveOverlay } from './DriveOverlay';

/** Shows the drive, or the 2D city debug map when opened with ?debug=map. */
export function App() {
  return isDebugMapRequested() ? <DebugMap /> : <Drive />;
}

/**
 * True when the page was opened with ?debug=map. Allowed in production too so the map
 * can be shown off; it's lazy-loaded, so normal visitors never download it.
 */
function isDebugMapRequested(): boolean {
  return new URLSearchParams(window.location.search).get('debug') === 'map';
}

/**
 * Until Phase 4 adds the setup screen, a trip starts right away. The URL can set it up:
 * ?minutes=5&seed=1&trip=42&pref=normal&speed=10 (speed multiplies time, for checking).
 */
function optionsFromUrl(): DriveOptions {
  const params = new URLSearchParams(window.location.search);
  const number = (key: string, fallback: number, min: number, max: number): number => {
    const value = Number(params.get(key));
    return Number.isFinite(value) && value >= min && value <= max ? value : fallback;
  };
  const pref = params.get('pref');
  return {
    citySeed: params.get('seed') ?? '1',
    tripSeed: params.get('trip') ?? String(Math.floor(Math.random() * 1_000_000)),
    minutes: number('minutes', 5, 1, 180),
    preference: ROUTE_PREFERENCES.includes(pref as RoutePreference)
      ? (pref as RoutePreference)
      : 'normal',
    speedUp: number('speed', 1, 0.1, 600),
  };
}

/** Hosts the 3D canvas and the overlay. React never touches Three.js directly. */
function Drive() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [options] = useState(optionsFromUrl);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new SceneRenderer(canvas, options);
    engine.start();
    return () => engine.dispose();
  }, [options]);

  return (
    <>
      <canvas ref={canvasRef} className="scene" />
      <DriveOverlay />
    </>
  );
}
