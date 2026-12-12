import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Real browser and a real app: a drifted step waits for its action timeout.
    testTimeout: 90_000,
    hookTimeout: 120_000,
  },
});
