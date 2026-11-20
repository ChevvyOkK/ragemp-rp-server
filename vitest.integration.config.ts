import { defineConfig } from 'vitest/config';

// Integration tests against real MariaDB and Redis (docker compose locally, service containers in CI).
export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tests/integration/global-setup.ts'],
    // All files share one database, so they run one after another.
    fileParallelism: false,
    testTimeout: 30000,
  },
});
