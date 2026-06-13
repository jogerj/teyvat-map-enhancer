# AGENTS.md

Notes for humans and AI coding agents working in this repo. Read [README.md](README.md) first for the install / user-facing view.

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
│   ├── lib/                       Browser-only modules: point-id extractor,
│   │                                comments API client, DOM renderer.
│   ├── template.user.js            Editable userscript source. Contains
│   │                                userscript-specific orchestration plus
│   │                                `// {{ INJECT path }}` markers where lib
│   │                                modules are bundled in.
│   └── teyvat-map-enhancer.user.js GENERATED — do not edit by hand.
├── tests/                         Vitest tests for every lib module.
├── .github/workflows/             CI: commitlint, prettier, tests + bundle
│                                    verify, release-please.
├── data/                          Gitignored. `npm run build` writes the
│                                    Node-side match table here for diffing.
├── .prettierrc.json               printWidth 100, single quotes, es5 commas.
├── .node-version                  24 — picked up by nvm/fnm/asdf/volta.
└── commitlint.config.js           Conventional Commits, plus `tune` allowlisted.
```

## Shipped = tested

The userscript is a **generated artifact**, not a hand-edited file:

```
userscript/template.user.js
    + scripts/lib/{transform,match,fetchHoyolab,fetchAppsample}.mjs
    + userscript/lib/{point-id,comments-api,render}.mjs
            │
            ▼  npm run build:userscript
userscript/teyvat-map-enhancer.user.js
```

Each lib module is unit-tested with vitest. The bundler (`scripts/bundle-userscript.mjs`) reads the template, replaces each `// {{ INJECT <path> }}` marker with that file's contents (stripping `import`/`export` keywords), and runs prettier on the result. CI runs `npm run build:userscript` followed by `git diff --exit-code` so anyone touching a lib module or the template without rebuilding gets a red check.

**Always run `npm run build:userscript` after editing the template or any bundled lib module.** Otherwise the committed artifact drifts and CI fails.

## Algorithm overview

HoYoLab's map and appsample's map cover the same Teyvat geography but use unrelated id spaces and different coordinate systems. The id-translation table is built by spatially aligning markers across the two systems.

The pipeline runs **in the browser** on cold load (~5–10 seconds) and the result is cached:

1. **Fetch sources**. HoYoLab's `/v1/map/point/list` per map id, label tree for human-readable names, plus appsample's `markers_all.v5.json` (one blob covering all maps).
2. **Singleton anchor discovery**. Find every `label_id` with exactly one marker on each side — bosses, unique landmarks. About 72 candidates for Teyvat.
3. **RANSAC over singletons**. Random 3-point subsets fit a 2-D affine transform between the two coordinate systems; pick the subset with the most inliers (default tolerance ~50 hoyo pixels). ~56 of 72 singletons survive as the consensus anchor set. The remaining 16 are pairs the two systems put in slightly different places (e.g., boss spawn vs encounter zone) or that share a `label_id` while referring to different in-game objects.
4. **Sub-region transforms**. Some appsample regions are rendered at a constant offset from the main coord system (Inazuma at ~2204 px, the Easy Breeze Holiday Resort area at ~2000 px). The RANSAC-rejected singletons cluster cleanly by hoyo `area_id`; each cluster fits its own affine. A small hand-picked anchor table fills regions where there aren't enough singletons. Each sub-transform is restricted to its area's hoyo point bucket during matching, to prevent false-positive cross-area matches.
5. **Category aliases**. appsample collapses several hoyo categories under one type — e.g., `o18` covers Seelie / Warming Seelie / Electro Seelie; `o8` covers all seven regional Shrines of Depths. Aliased appsample types can match any hoyo `label_id` in the alias set.
6. **Comment-support filter**. appsample doesn't expose comments for some category groups (`Animals 273`, `Fishing 232`, `Wood 173`, `Inventory / Materials 60`, `Enemies 50`). Markers in those groups are dropped before matching — fetching their comments would always return empty. Drops ~44k of 75k Teyvat appsample markers.
7. **Region blacklist**. Known "empty pocket" on appsample where markers can't be aligned to anything geographic (a level-6 chest cluster around lng `[0.39, 0.69]`, lat `[0.10, 0.26]`).
8. **Match**. For each surviving appsample marker, project it through the global affine and every sub-transform. Keep all hoyo candidates within 50 px. Assign greedily: shortest distance wins.

Outcome: **~99.6% match rate on Teyvat** (29,958 / 29,971 comment-supporting markers), **99–100%** on the sub-region maps. The remaining gap is data-shape differences neither system can reconcile — appsample-only overlay markers, mid-cluster cardinality mismatches, one orphan category id.

## Runtime overlay

Click → render flow in the userscript:

- `installClickTracker()` — capture-phase listener on every `.leaflet-marker-icon` records `lastClickedMarker` and triggers a render attempt.
- `installXhrHook()` — monkey-patches `XMLHttpRequest.prototype.open` to grab the `point_id` query param when HoYoLab fires `GET .../v1/map/point/info`. That XHR is the only reliable place to read the clicked point's id (the popup DOM carries no ids); on re-clicks the response is often served from an in-memory cache and the XHR never fires, so we fall back to a `markerToPointId` WeakMap populated by previous clicks.
- `triggerRender()` — polls briefly for `.leaflet-popup` to appear, then renders into `.map-popup__content` via `ensureHost()`. Polling (rather than `MutationObserver`) because Leaflet **reuses** the popup DOM element and only resets its inner content on re-click — no childList mutation fires for the wrapper.
- `renderForPoint(popup, hoyoId)` — looks up the match in the cached table, fetches the comments thread, and renders the panel (heading link + comment cards, or empty/error pill).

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
npm test            # vitest run
npm run test:watch  # watch mode
```

Seven test files, 38 tests:

- `tests/transform.test.mjs` — `fitAffine` recovery, `applyAffine`, `residuals`.
- `tests/match.test.mjs` — `typeNumber`, `bucketByLabel`, `matchMarkers` (greedy, label filtering, threshold).
- `tests/fetchHoyolab.test.mjs`, `tests/fetchAppsample.test.mjs` — fetcher happy path + error cases (mocked fetch).
- `tests/point-id.test.mjs` — URL pattern matcher.
- `tests/comments-api.test.mjs` — request URL shape + single retry behaviour.
- `tests/render.test.mjs` — jsdom rendering of comments / empty pill / error pill / heading link.

The bundler tests the **same** modules that get inlined into the shipped userscript — there's no second copy that could drift.

## Conventions

- **Conventional Commits.** `feat`, `fix`, `refactor`, `docs`, `chore`, `ci`, `build`, `test`, `style`, `perf`, `revert`, plus `tune` (historical). Subject case not enforced. Commitlint runs on every PR / push.
- **Prettier** for formatting. `npm run format:check` runs in CI.
- **release-please** bumps `@version` in both `userscript/template.user.js` and `userscript/teyvat-map-enhancer.user.js` (both files carry the `// x-release-please-version` annotation). The release workflow uploads the artifact as a GitHub Release asset, which is what the userscript's `@updateURL` / `@downloadURL` point to.
- **`.git-blame-ignore-revs`** masks the one mechanical reformat commit. GitHub honours this automatically; locally run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once.

## Gotchas to remember

- **The userscript is generated.** Never edit `userscript/teyvat-map-enhancer.user.js` directly — your edits will be overwritten the next time someone runs `npm run build:userscript`. Edit `template.user.js` and the lib modules.
- **Constants must not be redeclared.** The lib modules carry their own endpoint constants (`HOYO_HOST`, `APPSAMPLE_PRIMARY`, `COMMENTS_HOST`, `APPSAMPLE_CDN`, `APPSAMPLE_MAP`). The template doesn't redefine them.
- **The bundler resolves cross-module references by injection order**, not by a module graph. `transform.mjs` must be injected before `match.mjs` because `match.mjs` uses `applyAffine` and `invertAffine`. Don't reorder injects unless you understand the deps.
- **Leaflet popup quirk.** Leaflet keeps the same `.leaflet-popup` DOM element across opens and just resets its content on re-click. A naive `MutationObserver` on body for `.leaflet-popup` additions misses re-opens entirely. Drive renders from clicks instead.
- **HoYoLab CSS specificity beats ours by default.** Anchors inside the popup get a default cyan from HoYoLab's stylesheet. Our overlay's selectors include `.appsample-host` to win specificity and set the colour explicitly.
- **First click of a marker fires `/v1/map/point/info`; re-clicks often don't.** HoYoLab caches the response. The `markerToPointId` WeakMap is our fallback.

## Quick command reference

```sh
npm ci                       # clean install
npm test                     # vitest
npm run build                # data/match-table.json (offline debug)
npm run build:userscript     # regenerate the shipped userscript artifact
npm run format               # prettier --write .
npm run format:check         # prettier --check .
```

## CI checklist

A PR has to be green on all three jobs in `.github/workflows/ci.yml`:

1. **commitlint** — every commit on the PR follows the convention.
2. **format** — `npm run format:check` passes.
3. **test** — `npm test` passes, the userscript bundle is up to date.
