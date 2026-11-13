import { useEffect, useRef } from 'react';
import { SceneRenderer } from '../render/scene';

/** Hosts the 3D canvas. The engine is created here but React never touches Three.js. */
export function App() {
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
