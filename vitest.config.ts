import { defineConfig } from 'vitest/config';

// Tests run in plain Node: src/sim/ must never need a browser.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    // Seeded city generation and traffic cases can exceed 5 s on shared CI runners.
    testTimeout: 30_000,
  },
});
