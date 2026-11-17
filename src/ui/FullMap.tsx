import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { formatClock } from '../lib/format';
import { CityMap, type MapView } from '../render/cityMap';
import type { Session } from '../state/session';
import { driveStore } from '../state/store';

/** Mouse-wheel zoom limits (canvas pixels per meter, relative to the whole-city view). */
const MAX_ZOOM_IN = 8;

/**
 * The full map, opened from the drive overlay (or with G): the whole city from above,
 * the route ahead and behind, the parking spot once it's chosen, and the car moving
 * live. Scroll to zoom, drag to move around, Esc or G to close.
 */
export function FullMap({ session, onClose }: { session: Session; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const timeLeft = useStore(driveStore, (s) => s.timeLeft);
  const phase = useStore(driveStore, (s) => s.phase);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const map = new CityMap(session.city, { satellite: true });
    let view: MapView | null = null;
    let fitted: MapView | null = null;
    let drag: { x: number; y: number } | null = null;
    let frame = 0;

    const size = (): { w: number; h: number; dpr: number } => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      return { w: canvas.clientWidth * dpr, h: canvas.clientHeight * dpr, dpr };
    };

    const draw = (): void => {
      const { w, h } = size();
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        fitted = map.fit(w, h);
        view = { ...fitted, center: { ...fitted.center } };
      }
      const trip = session.trip();
      if (view) {
        if (trip) {
          const s = trip.displayDistance(session.tripTime());
          map.draw(ctx, w, h, view, {
            route: trip.route,
            s,
            heading: trip.route.sample(s).heading,
            finalLeg: trip.phase !== 'cruising',
          });
        } else {
          map.draw(ctx, w, h, view, null);
        }
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    // Zoom toward the point under the mouse, so it stays put while zooming.
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      if (!view || !fitted) return;
      const { w, h, dpr } = size();
      const rect = canvas.getBoundingClientRect();
      const px = (e.clientX - rect.left) * dpr;
      const py = (e.clientY - rect.top) * dpr;
      const before = map.toWorld(view, w, h, px, py);
      const factor = Math.exp(-e.deltaY * 0.0015);
      view.zoom = Math.min(fitted.zoom * MAX_ZOOM_IN, Math.max(fitted.zoom, view.zoom * factor));
      const after = map.toWorld(view, w, h, px, py);
      view.center.x += before.x - after.x;
      view.center.y += before.y - after.y;
    };
    const onDown = (e: PointerEvent): void => {
      drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent): void => {
      if (!drag || !view) return;
      const { dpr } = size();
      view.center.x -= ((e.clientX - drag.x) * dpr) / view.zoom;
      view.center.y += ((e.clientY - drag.y) * dpr) / view.zoom;
      drag = { x: e.clientX, y: e.clientY };
    };
    const onUp = (): void => {
      drag = null;
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    return () => {
      cancelAnimationFrame(frame);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
    };
  }, [session]);

  // Esc closes the map. (G toggles it; that's handled by the overlay.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="full-map" role="dialog" aria-label="City map">
      <div className="full-map-header">
        <div>
          <strong>{formatClock(timeLeft)}</strong> left ·{' '}
          {phase === 'cruising' ? 'Exploring the city' : 'Heading to parking'}
        </div>
        <div className="full-map-legend">
          <span className="swatch driven" /> driven
          <span className="swatch ahead" /> ahead
          <span className="swatch park" /> parking spot
        </div>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <canvas ref={canvasRef} className="full-map-canvas" />
      <div className="full-map-hint">Scroll to zoom · drag to move · Esc or G to close</div>
    </div>
  );
}
