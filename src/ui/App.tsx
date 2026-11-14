import { useEffect, useRef } from 'react';
import { SceneRenderer } from '../render/scene';
import { DebugMap } from './DebugMap';

/** Shows the 3D scene, or the 2D city debug map when opened with ?debug=map in dev. */
export function App() {
  return isDebugMapRequested() ? <DebugMap /> : <DriveScene />;
}

/** True for dev builds opened with ?debug=map. */
function isDebugMapRequested(): boolean {
  return import.meta.env.DEV && new URLSearchParams(window.location.search).get('debug') === 'map';
}

/** Hosts the 3D canvas. The engine is created here but React never touches Three.js. */
function DriveScene() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new SceneRenderer(canvas);
    engine.start();
    return () => engine.dispose();
  }, []);

  return <canvas ref={canvasRef} className="scene" />;
}
