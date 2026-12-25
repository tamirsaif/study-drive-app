import { useEffect, useRef, useState } from 'react';
import type { City } from '../sim/city/generateCity';
import type { Rect, Vec2 } from '../sim/geometry';
import type { RoadType } from '../sim/roads/types';

const ROAD_WIDTH: Record<RoadType, number> = { local: 1.5, arterial: 2.4, highway: 3.5, ramp: 2 };
const ROUTE_COLOR = '#78bcff';

/** Draw a north-up cartographic view of the actual city, not a generic street map. */
function routeBounds(path: readonly Vec2[], fallback: Rect): Rect {
  if (path.length === 0) return fallback;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const p of path) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  // Include nearby streets even when the car has only travelled a short distance.
  const padX = Math.max(90, (450 - (maxX - minX)) / 2);
  const padY = Math.max(90, (450 - (maxY - minY)) / 2);
  return { minX: minX - padX, maxX: maxX + padX, minY: minY - padY, maxY: maxY + padY };
}

function drawMap(
  ctx: CanvasRenderingContext2D,
  city: City,
  path: Vec2[],
  w: number,
  h: number,
  view: 'route' | 'city',
) {
  const b = view === 'route' ? routeBounds(path, city.bounds) : city.bounds;
  const pad = Math.min(w, h) * 0.09;
  const scale = Math.min((w - 2 * pad) / (b.maxX - b.minX), (h - 2 * pad) / (b.maxY - b.minY));
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const project = (p: Vec2): Vec2 => ({
    x: w / 2 + (p.x - cx) * scale,
    y: h / 2 - (p.y - cy) * scale,
  });
  const trace = (points: readonly Vec2[]) => {
    points.forEach((p, i) => {
      const { x, y } = project(p);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
  };
  const polygon = (points: readonly Vec2[], color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    trace(points);
    ctx.closePath();
    ctx.fill();
  };
  const fillRect = (r: Rect, color: string) => {
    const p = project({ x: r.minX, y: r.maxY });
    ctx.fillStyle = color;
    ctx.fillRect(p.x, p.y, (r.maxX - r.minX) * scale, (r.maxY - r.minY) * scale);
  };

  // Land, water and the building footprints give the route real geographic context.
  const terrain = city.scenery?.terrain;
  ctx.fillStyle = terrain ? '#122c40' : '#18262c';
  ctx.fillRect(0, 0, w, h);
  if (terrain) {
    for (const land of terrain.land) polygon(land, '#192930');
    polygon([...terrain.beach.top, ...terrain.beach.bottom.slice().reverse()], '#505044');
    fillRect(terrain.promenade, '#334044');
  }
  for (const block of city.blocks) {
    fillRect(block.lot, block.use === 'park' ? '#29443b' : '#233439');
  }
  for (const building of city.buildings) fillRect(building.footprint, '#35464c');

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const type of ['local', 'arterial', 'ramp', 'highway'] as const) {
    ctx.beginPath();
    for (const edge of city.graph.edges) {
      if (edge.type !== type || (edge.twin !== null && edge.id > edge.twin)) continue;
      trace(edge.centerline);
    }
    ctx.strokeStyle = type === 'local' ? '#4a5b60' : '#6a7b81';
    ctx.lineWidth = ROAD_WIDTH[type];
    ctx.stroke();
  }
  if (terrain) {
    ctx.strokeStyle = '#647378';
    ctx.lineWidth = 2;
    ctx.beginPath();
    trace([terrain.pier.from, terrain.pier.to]);
    ctx.stroke();
  }

  // A dark casing keeps the driven line legible even when it crosses major roads.
  if (path.length > 0) {
    ctx.beginPath();
    trace(path);
    ctx.strokeStyle = '#0a1925';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = ROUTE_COLOR;
    ctx.lineWidth = 3.8;
    ctx.stroke();

    const marker = (point: Vec2, color: string) => {
      const { x, y } = project(point);
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#11202b';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 4.3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    };
    const first = path[0];
    const last = path[path.length - 1];
    if (first) marker(first, '#f4f8ff');
    if (last) marker(last, '#78e4bd');
  }

  // Scale and compass remain the same apparent size at every responsive map size.
  const meters = [1000, 500, 250, 100, 50, 20].find((m) => m * scale <= 100) ?? 10;
  const length = meters * scale;
  ctx.fillStyle = '#b9cbd6';
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`${meters} m`, 17, h - 28);
  ctx.strokeStyle = '#b9cbd6';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(17, h - 19);
  ctx.lineTo(17 + length, h - 19);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillText('N', w - 24, 19);
  ctx.beginPath();
  ctx.moveTo(w - 24, 26);
  ctx.lineTo(w - 29, 38);
  ctx.lineTo(w - 24, 34);
  ctx.lineTo(w - 19, 38);
  ctx.closePath();
  ctx.fill();
}

export function RouteMap({ city, path }: { city: City; path: Vec2[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<'route' | 'city'>('route');

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const render = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawMap(ctx, city, path, width, height, view);
    };
    render();
    const observer = new ResizeObserver(render);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [city, path, view]);

  return (
    <div className="route-map-frame">
      <div className="route-map-toolbar">
        <div className="route-view-switch" role="group" aria-label="Map view">
          <button type="button" aria-pressed={view === 'route'} onClick={() => setView('route')}>
            Route
          </button>
          <button type="button" aria-pressed={view === 'city'} onClick={() => setView('city')}>
            Full city
          </button>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        className="route-map"
        aria-label="Map of the actual route you drove"
        role="img"
      />
      <div className="route-legend" aria-label="Map legend">
        <span>
          <i className="legend-route" /> Driven route
        </span>
        <span>
          <i className="legend-start" /> Start
        </span>
        <span>
          <i className="legend-end" /> End
        </span>
      </div>
    </div>
  );
}
