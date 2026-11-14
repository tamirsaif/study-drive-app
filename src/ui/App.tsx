import { useEffect, useRef } from 'react';
import { SceneRenderer } from '../render/scene';
import { DebugMap } from './DebugMap';

/** Shows the 3D scene, or the 2D city debug map when opened with ?debug=map. */
export function App() {
  return isDebugMapRequested() ? <DebugMap /> : <DriveScene />;
}

/**
 * True when the page was opened with ?debug=map. Allowed in production too so the map
 * can be shown off; it's lazy-loaded, so normal visitors never download it.
 */
function isDebugMapRequested(): boolean {
  return new URLSearchParams(window.location.search).get('debug') === 'map';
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
