import type { KeyValueStorage } from '../../src/state/persistence';

/** An in-memory stand-in for localStorage. */
export class MemoryStorage implements KeyValueStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

/** A clock the test moves by hand. */
export class FakeClock {
  ms = 0;
  advance(seconds: number): void {
    this.ms += seconds * 1000;
  }
}
