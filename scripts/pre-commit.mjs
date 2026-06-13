#!/usr/bin/env node
/**
 * Pre-commit hook orchestrator. Two jobs:
 *
 *   1. Rebuild the userscript bundle so the generated artifact stays in
 *      sync with template + lib modules (CI bundle-verify step).
 *   2. Run prettier on every staged text file so format:check passes
 *      in CI without ever surprising a contributor.
 *
 * Both outputs are re-staged before the commit proceeds. To bypass the
 * hook for a one-off commit, run `SKIP_SIMPLE_GIT_HOOKS=1 git commit ...`.
 *
 * Invoked from package.json's `simple-git-hooks` config via plain `node`,
 * so it works in Git for Windows' bundled sh (which doesn't have pnpm on
 * PATH).
 */
import { execSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundle = 'userscript/teyvat-map-enhancer.user.js';

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { cwd: repoRoot, stdio: 'inherit', ...opts });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

// 1. Rebuild the bundle.
run(process.execPath, ['scripts/bundle-userscript.mjs']);

// 2. Format every staged text file. --ignore-unknown skips binary files
//    and anything prettier has no parser for.
const stagedRaw = execSync('git diff --cached --name-only --diff-filter=ACMR', {
  cwd: repoRoot,
}).toString();
const staged = stagedRaw
  .split('\n')
  .map((s) => s.trim())
  .filter(Boolean);

const filesToFormat = [...new Set([...staged, bundle])].filter((p) =>
  existsSync(resolve(repoRoot, p))
);

if (filesToFormat.length > 0) {
  const prettierBin = resolve(repoRoot, 'node_modules/prettier/bin/prettier.cjs');
  run(process.execPath, [prettierBin, '--write', '--ignore-unknown', ...filesToFormat]);
}

// 3. Re-stage anything the bundler or prettier may have rewritten.
run('git', ['add', ...filesToFormat]);
