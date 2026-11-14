/**
 * The trip clock: how many seconds of trip have passed, not counting pauses.
 * It takes timestamps (from performance.now() in the app, or a fake clock in tests)
 * instead of reading the time itself, so it stays pure and testable.
 */
export class TripClock {
  private startMs: number | null = null;
  private pausedAtMs: number | null = null;
  private pausedTotalMs = 0;

  get started(): boolean {
    return this.startMs !== null;
  }

  get paused(): boolean {
    return this.pausedAtMs !== null;
  }

  start(nowMs: number): void {
    this.startMs = nowMs;
    this.pausedAtMs = null;
    this.pausedTotalMs = 0;
  }

  pause(nowMs: number): void {
    if (this.started && !this.paused) this.pausedAtMs = nowMs;
  }

  resume(nowMs: number): void {
    if (this.pausedAtMs === null) return;
    this.pausedTotalMs += nowMs - this.pausedAtMs;
    this.pausedAtMs = null;
  }

  /** Seconds of trip time at `nowMs`. Frozen while paused. */
  elapsed(nowMs: number): number {
    if (this.startMs === null) return 0;
    const end = this.pausedAtMs ?? nowMs;
    return Math.max(0, (end - this.startMs - this.pausedTotalMs) / 1000);
  }
}
