import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts, which is rooted at src/cef for the UI build.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
