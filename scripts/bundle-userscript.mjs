#!/usr/bin/env node
/**
 * Bundle the userscript from `userscript/template.user.js` plus the tested
 * lib modules. Replaces each `// {{ INJECT <path> }}` marker with the
 * contents of that file (relative to the repo root), after stripping ESM
 * `import` / `export` keywords. Finally formats the output with prettier so
 * it matches `format:check`.
 *
 * Why a tiny custom bundler (not Rollup/esbuild)?
 *  - The lib modules already live in the same IIFE-style scope as the
 *    userscript template; we want each module's source dropped in verbatim,
 *    not wrapped in an extra IIFE or `__defProp` shim.
 *  - All cross-module references are resolved by *order* of injection (the
 *    template lists transform.mjs before match.mjs, etc.) — no module graph,
 *    no namespace collisions to manage beyond what the constants-conflict
 *    section of the brief already enumerates.
 *  - Idempotent: every invocation reads template + libs from disk, so running
 *    the bundler twice produces byte-identical output.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const TEMPLATE_PATH = resolve(REPO_ROOT, 'userscript/template.user.js');
const OUTPUT_PATH = resolve(REPO_ROOT, 'userscript/teyvat-map-enhancer.user.js');

const INJECT_RE = /^([ \t]*)\/\/\s*\{\{\s*INJECT\s+(\S+)\s*\}\}\s*$/gm;

/**
 * Strip ESM `import` and `export` syntax from a module so its contents can be
 * concatenated directly into a non-module script.
 *
 *  - Whole `import ... from '...';` statements (single-line) are removed.
 *  - Leading `export ` is removed from declarations (`export function foo`,
 *    `export async function foo`, `export const FOO`, `export class Bar`,
 *    `export let`, `export var`).
 *  - We do not handle re-exports (`export { foo } from ...`) or namespace
 *    imports (`import * as X`); the lib modules don't use them.
 */
function stripModuleSyntax(src) {
  let out = src;
  // Drop import statements. All imports in the bundled libs are single-line.
  out = out.replaceAll(/^[ \t]*import[\s\S]*?from\s+['"][^'"]+['"];?[ \t]*\r?\n/gm, '');
  // Drop leading `export ` on declarations.
  out = out.replaceAll(
    /^([ \t]*)export\s+(?=(async\s+function|function|const|let|var|class)\b)/gm,
    '$1'
  );
  return out;
}

/**
 * Indent every non-empty line of `src` by `indent`.
 */
function indentBlock(src, indent) {
  if (!indent) {
    return src;
  }
  return src
    .split('\n')
    .map((line) => (line.length === 0 ? line : indent + line))
    .join('\n');
}

function bundle() {
  const template = readFileSync(TEMPLATE_PATH, 'utf8');
  const seen = new Set();
  const output = template.replaceAll(INJECT_RE, (_match, indent, relPath) => {
    if (seen.has(relPath)) {
      throw new Error(`bundle-userscript: duplicate INJECT for "${relPath}"`);
    }
    seen.add(relPath);
    const abs = resolve(REPO_ROOT, relPath);
    const raw = readFileSync(abs, 'utf8');
    const stripped = stripModuleSyntax(raw).replace(/\s+$/, ''); // trim trailing blank lines
    const banner = `// === bundled from ${relPath.replaceAll('\\', '/')} ===`;
    const body = `${banner}\n${stripped}`;
    return indentBlock(body, indent);
  });
  writeFileSync(OUTPUT_PATH, output);
}

/**
 * Run prettier on the bundled output via its programmatic API. Picks up the
 * repo's .prettierrc.json automatically (via resolveConfig). Avoids spawning
 * a subprocess — which on Windows would need shell:true to launch the .cmd
 * shim, tripping Node 24's DEP0190 deprecation warning.
 */
async function runPrettier() {
  const content = readFileSync(OUTPUT_PATH, 'utf8');
  const options = (await resolveConfig(OUTPUT_PATH)) ?? {};
  const formatted = await format(content, { ...options, filepath: OUTPUT_PATH });
  writeFileSync(OUTPUT_PATH, formatted);
}

bundle();
await runPrettier();
console.log(`Bundled userscript → ${OUTPUT_PATH}`);
