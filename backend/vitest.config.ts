import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: './tests/global-setup.ts',
    setupFiles: './tests/env.ts',
    testTimeout: 20_000,
    hookTimeout: 30_000,
    // Each file gets its own database and Redis DB number, so files can run side by side.
    maxWorkers: 4,
  },
});
