import { defineConfig } from 'vitest/config';

/* Unit tests run in Node against the engine's TypeScript modules (no DOM, no app plugins). */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
