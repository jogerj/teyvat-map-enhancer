import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    environmentMatchGlobs: [
      ['tests/render.test.mjs', 'jsdom'],
      ['tests/point-id.test.mjs', 'jsdom'],
    ],
    include: ['tests/**/*.test.mjs'],
  },
});
