import { useEffect, useRef } from 'react';
import { SceneRenderer, type SceneMode } from '../render/scene';
import type { Session } from '../state/session';

/** Hosts the 3D canvas. The engine is created here but React never touches Three.js. */
export function Scene({ session, mode }: { session: Session; mode: SceneMode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new SceneRenderer(canvas, session, mode);
    engine.start();
    return () => engine.dispose();
  }, [session, mode]);

  return <canvas ref={canvasRef} className="scene" />;
}
