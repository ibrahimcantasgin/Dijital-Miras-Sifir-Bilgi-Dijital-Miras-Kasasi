import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/globalSetup.ts'],
    env: { DM_SERVER_ARGON2: 'fast', DM_QUIET: '1' },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
