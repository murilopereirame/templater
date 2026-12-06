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
  },
});
