import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

// Symbols the bundler inlines into the userscript at the `// {{ INJECT … }}`
// markers (exports of scripts/lib/*.mjs + userscript/lib/*.mjs). In the
// template SOURCE they are referenced but not defined — the definitions only
// exist post-bundle — so they read as globals here. Keep in sync with the lib
// module exports.
const injectedLibGlobals = Object.fromEntries(
  [
    'applyAffine',
    'bucketByLabel',
    'fetchAppsampleMarkers',
    'fetchComments',
    'fetchHoyolabLabelTree',
    'fetchHoyolabPoints',
    'fitAffine',
    'invertAffine',
    'matchMarkers',
    'renderComments',
    'renderEmptyState',
    'renderError',
    'renderPanel',
    'residuals',
    'typeNumber',
  ].map((name) => [name, 'readonly'])
);

// Flat config. ESLint handles code correctness only — Prettier owns
// formatting, so `prettier` is spread in last to switch off every rule that
// would overlap or fight it. See AGENTS.md for the lint/format split.
export default [
  {
    // The shipped userscript is a GENERATED artifact (bundler output). We lint
    // its sources — template.user.js + the lib modules — not the bundle.
    ignores: [
      'node_modules/',
      'data/',
      'research/',
      'CHANGELOG.md',
      'pnpm-lock.yaml',
      'userscript/teyvat-map-enhancer.user.js',
    ],
  },

  js.configs.recommended,

  {
    // Project-wide language defaults + the handful of correctness rules we
    // enforce on top of `recommended`.
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
    rules: {
      'no-unused-vars': 'error',
      // Require strict equality everywhere except the `x == null` idiom, which
      // intentionally matches both null and undefined.
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',
    },
  },

  {
    // Node-side code: build scripts, tested lib modules, and root config
    // files all run under Node.
    files: ['scripts/**/*.mjs', '*.mjs', '*.js'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },

  {
    // Tests run under Node (vitest), but the DOM-touching ones opt into a
    // jsdom environment via the `// @vitest-environment jsdom` pragma, so they
    // need browser globals too.
    files: ['tests/**/*.mjs'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },

  {
    // Browser-side userscript sources. `L` is Leaflet, injected by the
    // HoYoLab page at runtime (the userscript runs with @grant none).
    files: ['userscript/template.user.js', 'userscript/lib/**/*.mjs'],
    languageOptions: {
      globals: {
        ...globals.browser,
        L: 'readonly',
      },
    },
  },

  {
    // The template references lib exports the bundler inlines at build time.
    files: ['userscript/template.user.js'],
    languageOptions: {
      globals: { ...injectedLibGlobals },
    },
  },

  prettier,

  {
    rules: {
      curly: ['error', 'all'],
    },
  },
];
