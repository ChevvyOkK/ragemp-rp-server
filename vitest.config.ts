import { configDefaults, defineConfig } from 'vitest/config';

// Unit tests: no database, no Redis. Separate from vite.config.ts, which is rooted at src/cef.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'tests/integration/**'],
    environment: 'node',
  },
});
