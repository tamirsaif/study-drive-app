import { defineConfig } from 'vitest/config';

// `npm run pacing:report`: runs the full pacing grid and prints a results table.
// Kept out of the normal test run because it repeats what the pacing tests check.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/report/**/*.report.ts'],
    testTimeout: 600_000,
    silent: false,
  },
});
