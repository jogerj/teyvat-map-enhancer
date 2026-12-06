# AGENTS.md

Notes for humans and AI coding agents working in this repo. With the working directory at the root of this repo, read [README.md](README.md) first for the install / user-facing view.

## What this project is

A Tampermonkey/Violentmonkey userscript that injects appsample.com community comments into HoYoLab's official Genshin Impact map popups. Everything runs in the browser — no backend, no proxy. The script fetches HoYoLab and appsample data on first load, computes an id-translation table between the two systems in JavaScript, caches it in `localStorage`, and uses it to look up the appropriate appsample comment thread when the user clicks a HoYoLab marker.

## Layout

```
.
├── scripts/
│   ├── lib/                       Shared algorithm modules (used by both
│   │   ├── transform.mjs           the Node build script and the bundled
│   │   ├── match.mjs               userscript). Pure functions, vitest-tested.
│   │   ├── fetchHoyolab.mjs
│   │   └── fetchAppsample.mjs
│   ├── build-match-table.mjs       Node-only build. Writes data/match-table.json
│   │                                for offline algorithm debugging. Gitignored.
│   └── bundle-userscript.mjs       Generates the shipped userscript from the
│                                     template + lib modules.
├── userscript/
│   ├── lib/                       Browser-only modules: comments API client
│   │                                and DOM renderer.
│   ├── template.user.js            Editable userscript source. Contains
│   │                                userscript-specific orchestration plus
│   │                                `// {{ INJECT path }}` markers where lib
│   │                                modules are bundled in.
│   └── teyvat-map-enhancer.user.js GENERATED — do not edit by hand.
├── tests/                         Vitest tests for every lib module.
├── .github/workflows/             CI: lint + format + commitlint (one job),
│                                    tests + bundle verify, release-please.
├── data/                          Gitignored. `pnpm run build` writes the
│                                    Node-side match table here for diffing.
├── eslint.config.mjs              Flat config. Correctness rules only; Prettier owns format.
├── .prettierrc.json               printWidth 100, single quotes, es5 commas.
├── .node-version                  24 — picked up by nvm/fnm/asdf/volta.
└── commitlint.config.js           Conventional Commits, plus `tune` allowlisted.
```

## Shipped = tested

The userscript is a **generated artifact**, not a hand-edited file:

```
userscript/template.user.js
    + scripts/lib/{transform,match,fetchHoyolab,fetchAppsample}.mjs
    + userscript/lib/{comments-api,render}.mjs
            │
            ▼  pnpm run build:userscript
userscript/teyvat-map-enhancer.user.js
```

Each lib module is unit-tested with vitest. The bundler (`scripts/bundle-userscript.mjs`) reads the template, replaces each `// {{ INJECT <path> }}` marker with that file's contents (stripping `import`/`export` keywords), and runs prettier on the result. CI runs `pnpm run build:userscript` followed by `git diff --exit-code` so anyone touching a lib module or the template without rebuilding gets a red check.

**Always run `pnpm run build:userscript` after editing the template or any bundled lib module.** Otherwise the committed artifact drifts and CI fails.

A `pre-commit` hook installed by [simple-git-hooks](https://github.com/toplenboren/simple-git-hooks) (configured in `package.json` and installed automatically when you run `pnpm install`) re-runs `build:userscript` and `git add`s the result before each commit, so the artifact stays in sync without thinking about it. Skip it for a one-off commit with `SKIP_SIMPLE_GIT_HOOKS=1 git commit ...`.

## Algorithm overview

HoYoLab's map and appsample's map cover the same Teyvat geography but use unrelated id spaces and different coordinate systems. The id-translation table is built by spatially aligning markers across the two systems.

The pipeline runs **in the browser** on cold load (~5–10 seconds) and the result is cached:

1. **Fetch sources**. HoYoLab's `/v1/map/point/list` per map id, label tree for human-readable names, plus appsample's `markers_all.v5.json` (one blob covering all maps).
2. **Singleton anchor discovery**. Find every `label_id` with exactly one marker on each side — bosses, unique landmarks. About 72 candidates for Teyvat.
3. **RANSAC over singletons**. Random 3-point subsets fit a 2-D affine transform between the two coordinate systems; pick the subset with the most inliers (default tolerance ~50 hoyo pixels). ~56 of 72 singletons survive as the consensus anchor set. The remaining 16 are pairs the two systems put in slightly different places (e.g., boss spawn vs encounter zone) or that share a `label_id` while referring to different in-game objects.
4. **Sub-region transforms**. Some appsample regions are rendered at a constant offset from the main coord system (Inazuma at ~2204 px, the Easy Breeze Holiday Resort area at ~2000 px). The RANSAC-rejected singletons cluster cleanly by hoyo `area_id`; each cluster fits its own affine. A small hand-picked anchor table fills regions where there aren't enough singletons. Each sub-transform is restricted to its area's hoyo point bucket during matching, to prevent false-positive cross-area matches.
5. **Category aliases**. appsample collapses several hoyo categories under one type — e.g., `o18` covers Seelie / Warming Seelie / Electro Seelie; `o8` covers all seven regional Shrines of Depths. Aliased appsample types can match any hoyo `label_id` in the alias set.
6. **Comment-support filter**. appsample doesn't expose comments for some category groups (`Animals 273`, `Fishing 232`, `Wood 173`, `Inventory / Materials 60`, `Enemies 50`). Markers in those groups are dropped before matching — fetching their comments would always return empty. Drops ~44k of 75k Teyvat appsample markers.
7. **Region blacklist** (`APPSAMPLE_BLACKLIST_REGIONS`). Config seam for empty appsample pockets that can't be aligned to anything geographic. Currently empty — the earlier `level=6` Mondstadt entry overlapped real chests and was removed.
8. **Match**. For each surviving appsample marker, project it through the global affine and every sub-transform. Keep all hoyo candidates within 50 px. Assign greedily: shortest distance wins.

Outcome: **~99.6% match rate on Teyvat** (29,958 / 29,971 comment-supporting markers), **99–100%** on the sub-region maps. The remaining gap is data-shape differences neither system can reconcile — appsample-only overlay markers, mid-cluster cardinality mismatches, one orphan category id.

## Runtime overlay

Popup → render flow in the userscript:

- `installPopupHook()` — monkey-patches `L.Popup.prototype.onAdd`. Every time HoYoLab opens a popup, the patched method reads `this._source.pointId` (HoYoLab attaches `.pointId` to every Leaflet marker layer it creates) and schedules a render on the next animation frame. This covers DOM markers, canvas-rendered markers, and re-opens of the same marker — the earlier click-listener + XHR approach missed canvas markers entirely (HoYoLab renders most markers onto a `canvas.leaflet-canvas-icon-layer`, no per-marker DOM nodes) and missed re-opens of any marker (HoYoLab caches `/point/info` responses in memory, so the XHR doesn't re-fire).
- `renderForPoint(popup, hoyoId)` — looks up the match in the cached table, fetches the comments thread, and renders the panel (heading link + comment cards, or empty/error pill).
- `pendingPopupHosts` — Set of `{popup, hoyoId}` shown a "Building marker index…" pill during the cold build. `flushPendingPopups()` promotes them to real renders once the first build resolves.

## Caching

```
localStorage key:   teyvat-map-enhancer/match-table-v1
value shape:        { builtAt: ISO-8601, schemaVersion: 1, matches: { [hoyoId]: [appsampleId, type] } }
hard TTL:           7 days  — past this, must rebuild before any matches render
soft TTL:           24h     — use cached AND kick off a background rebuild
```

The build is coalesced via a shared `buildInFlight` promise so concurrent calls don't duplicate work. `writeCache()` wraps `setItem` in try/catch in case the quota is exceeded.

## Testing

```sh
pnpm test            # vitest run
pnpm run test:watch  # watch mode
```

Six test files, 31 tests:

- `tests/transform.test.mjs` — `fitAffine` recovery, `applyAffine`, `residuals`.
- `tests/match.test.mjs` — `typeNumber`, `bucketByLabel`, `matchMarkers` (greedy, label filtering, threshold).
- `tests/fetchHoyolab.test.mjs`, `tests/fetchAppsample.test.mjs` — fetcher happy path + error cases (mocked fetch).
- `tests/comments-api.test.mjs` — request URL shape + single retry behaviour.
- `tests/render.test.mjs` — jsdom rendering of comments / empty pill / error pill / heading link.

The bundler tests the **same** modules that get inlined into the shipped userscript — there's no second copy that could drift.

## Conventions

- **Conventional Commits.** `feat`, `fix`, `refactor`, `docs`, `chore`, `ci`, `build`, `test`, `style`, `perf`, `revert`, plus `tune` (historical). Subject case not enforced. Commitlint runs on every PR / push.
- **Prettier** for formatting. `pnpm run format:check` runs in CI.
- **release-please** bumps `@version` in both `userscript/template.user.js` and `userscript/teyvat-map-enhancer.user.js` (both files wrap the `@version` line in an `// x-release-please-start-version` … `// x-release-please-end` block; release-please only rewrites versions on the marker line itself or inside such a block). The release workflow uploads the artifact as a GitHub Release asset, which is what the userscript's `@updateURL` / `@downloadURL` point to.
- **`.git-blame-ignore-revs`** masks the one mechanical reformat commit. GitHub honours this automatically; locally run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once.

## Gotchas to remember

- **The userscript is generated.** Never edit `userscript/teyvat-map-enhancer.user.js` directly — your edits will be overwritten the next time someone runs `pnpm run build:userscript`. Edit `template.user.js` and the lib modules.
- **Constants must not be redeclared.** The lib modules carry their own endpoint constants (`HOYO_HOST`, `APPSAMPLE_PRIMARY`, `COMMENTS_HOST`, `APPSAMPLE_CDN`, `APPSAMPLE_MAP`). The template doesn't redefine them.
- **The bundler resolves cross-module references by injection order**, not by a module graph. `transform.mjs` must be injected before `match.mjs` because `match.mjs` uses `applyAffine` and `invertAffine`. Don't reorder injects unless you understand the deps.
- **Leaflet popup quirk.** Leaflet keeps the same `.leaflet-popup` DOM element across opens and just resets its content on re-click. A naive `MutationObserver` on body for `.leaflet-popup` additions misses re-opens entirely. We instead hook `L.Popup.prototype.onAdd`, which fires on every open and re-open.
- **HoYoLab's popup body is a Vue component that thrashes on (re-)open.** Opening or re-opening a popup triggers several rm/add cycles on `.map-popup` and its descendants within the first ~40 ms (HoYoLab's Vue render runs after onAdd, then again when more data arrives). If you mount the overlay host as a child of `.map-popup__content`, any of those cycles can tear it out along with your rendered comments. `ensureHost` therefore keeps one host node per popup wrapper in a `WeakMap` and installs a `MutationObserver` on the popup that re-parents the host into the live `.map-popup__content` whenever it changes.
- **Canvas vs DOM markers.** HoYoLab renders the bulk of map markers onto a single `canvas.leaflet-canvas-icon-layer` — there are no per-marker `.leaflet-marker-icon` DOM nodes for those. A capture-phase click listener on `.leaflet-marker-icon` would miss them entirely. The popup hook works because every marker layer (DOM or canvas) ends up as the popup's `_source` when opened.
- **HoYoLab caches `/point/info` in memory.** First click of a given marker fires `GET .../v1/map/point/info?point_id=…`; subsequent re-clicks usually serve from cache and the XHR never re-fires. Reading `pointId` from `popup._source` instead of from an XHR side-effect makes the read reliable across re-opens.
- **HoYoLab CSS specificity beats ours by default.** Anchors inside the popup get a default cyan from HoYoLab's stylesheet. Our overlay's selectors include `.appsample-host` to win specificity and set the colour explicitly.

## Quick command reference

This project uses **pnpm** (pinned via the `packageManager` field in `package.json`). Enable Corepack (`corepack enable`) and your shell will pick up the right pnpm version automatically.

```sh
pnpm install                  # install
pnpm test                     # vitest
pnpm run build                # data/match-table.json (offline debug)
pnpm run build:userscript     # regenerate the shipped userscript artifact
pnpm run format               # prettier --write .
pnpm run format:check         # prettier --check .
```

## CI checklist

A PR has to be green on both jobs in `.github/workflows/ci.yml`:

1. **checks** — one job running, in order: commitlint (every commit follows the
   convention), `pnpm run format:check` (Prettier), and `pnpm run lint` (ESLint).
2. **test** — `pnpm test` passes, the userscript bundle is up to date.

The fast checks share a single runner/install to keep CI minutes down, and the
workflow runs on PRs + pushes to `main` only (not bare `push`, which would
double-fire on PR branches).
