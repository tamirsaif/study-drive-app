/** Display helpers shared by the overlay, the GPS screen and the summary. */

/**
 * Seconds as a countdown clock: "1:02:05", "23:14", "0:07". Rounds up, so the
 * display reaches 0:00 exactly when the time is up rather than a second early.
 */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds - 1e-9));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Seconds as a friendly duration: "1 h 05 min", "25 min", "45 s". */
export function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  if (total < 60) return `${total} s`;
  const minutes = Math.round(total / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/** Meters as kilometers with one decimal: "12.4 km". */
export function formatKm(meters: number): string {
  return `${(meters / 1000).toFixed(1)} km`;
}
