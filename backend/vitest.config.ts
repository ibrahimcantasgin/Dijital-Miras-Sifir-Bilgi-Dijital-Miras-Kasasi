import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./test/globalSetup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { DM_SERVER_ARGON2: 'fast', DM_QUIET: '1', NODE_ENV: 'test' },
  },
});
