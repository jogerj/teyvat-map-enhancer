import { defineConfig } from 'vitest/config';

// `environment` defaults to 'node'. The handful of tests that need a DOM
// (currently just tests/render.test.mjs) opt in via a `// @vitest-environment
// jsdom` pragma at the top of the file. This replaces the v2 `environmentMatchGlobs`
// option, which was deprecated in vitest 3 and removed in vitest 4.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.mjs'],
  },
});
