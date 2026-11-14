import { useEffect, useRef } from 'react';
import type { City } from '../sim/city/generateCity';
import type { Vec2 } from '../sim/geometry';

const SIZE = 300;
const PADDING = 30;

/** A small map of the city's streets with the route you drove drawn over them. */
export function RouteMap({ city, path }: { city: City; path: Vec2[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = SIZE * dpr;
    canvas.height = SIZE * dpr;

    // Fit the whole city (highway included) into the square, north up.
    const b = city.bounds;
    const scale = (SIZE - 2 * PADDING) / Math.max(b.maxX - b.minX, b.maxY - b.minY);
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    ctx.setTransform(
      dpr * scale,
      0,
      0,
      -dpr * scale,
      dpr * (SIZE / 2 - cx * scale),
      dpr * (SIZE / 2 + cy * scale),
    );
    ctx.clearRect(b.minX - 1000, b.minY - 1000, 4000, 4000);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2 / scale;
    ctx.beginPath();
    for (const edge of city.graph.edges) {
      if (edge.twin !== null && edge.id > edge.twin) continue;
      edge.centerline.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    }
    ctx.stroke();

    const first = path[0];
    const last = path[path.length - 1];
    if (!first || !last) return;
    ctx.strokeStyle = '#4f9dff';
    ctx.lineWidth = 2.5 / scale;
    ctx.beginPath();
    path.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    for (const [p, color] of [
      [first, '#ffffff'],
      [last, '#3ddc84'],
    ] as const) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5 / scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [city, path]);

  return (
    <canvas
      ref={canvasRef}
      className="route-map"
      style={{ width: SIZE, height: SIZE }}
      aria-label="Map of the route you drove"
    />
  );
}
