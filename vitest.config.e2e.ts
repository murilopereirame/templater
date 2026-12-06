import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // The suites share one Redis queue with different settings (e.g. the
    // result TTL), so one app at a time.
    fileParallelism: false,
    // Real Postgres, Redis, S3 and Chromium: slower than unit tests, above all
    // on a cold CI runner.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
