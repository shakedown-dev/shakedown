import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Exported Playwright specs are written under test/.out and run by Playwright, not Vitest.
    exclude: ['**/node_modules/**', 'test/.out/**'],
    testTimeout: 180_000,
    hookTimeout: 60_000,
  },
});
