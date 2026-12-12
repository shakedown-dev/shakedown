import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Browser tests: generous timeouts, and one file at a time so timings stay meaningful.
    testTimeout: 120_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
