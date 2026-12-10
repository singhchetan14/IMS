import { defineConfig } from 'vitest/config';

// Unit tests cover the plain TypeScript in src/lib (no React Native runtime needed), so they
// run in Node with the rest of the monorepo's tests and stay fast.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
