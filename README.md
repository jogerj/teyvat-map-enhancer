# Teyvat Map Enhancer

A userscript that pulls [appsample.com](https://genshin-impact-map.appsample.com)'s community comments into the official [HoYoLab Genshin Impact map](https://act.hoyolab.com/ys/app/interactive-map/). Click any marker and the popup grows a `Community notes (N) ↗` heading with the community thread underneath.

![Demo 1](docs/images/demo-1.gif)
![Demo 2](docs/images/demo-2.gif)

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) (Chrome / Edge / Firefox / Safari) or [Violentmonkey](https://violentmonkey.github.io/).
2. Open the userscript: **[teyvat-map-enhancer.user.js](https://github.com/jogerj/teyvat-map-enhancer/releases/latest/download/teyvat-map-enhancer.user.js)**. Your userscript manager will prompt you to install.
3. Visit [the map](https://act.hoyolab.com/ys/app/interactive-map/) and open DevTools console — you should see `[teyvat-map-enhancer] boot complete`.
4. Click any marker. On the very first load there's a ~5–10 second pause while the script builds its marker translation table; you'll see a `Building marker index…` pill in the meantime. After that, popups render instantly.

Updates land automatically: the script's `@updateURL` points at the latest GitHub release, so Tampermonkey will offer to update whenever a new version is published.

## How it works

The official HoYoLab map and appsample's map cover the same Teyvat geography but use different coordinate systems and different marker id spaces. The script:

1. On first load (or after a 7-day cache expiry), fetches the full marker list from both sites.
2. Computes a translation table between the two id spaces in your browser. The table is cached in `localStorage` (~1 MB).
3. Hooks the popup open path. When you click a marker, the script grabs the HoYoLab point id from a network request, looks up the matching appsample id, fetches the comments thread (`https://cache-v2.lemonapi.com/comments/v2`), and renders it into the popup.

All endpoints are CORS-permissive — no auth, no proxy.

### Coverage and quirks

- **~99.9% of HoYoLab points are matched** to an appsample comment thread on the main Teyvat map. The remaining gap is genuine data-shape differences between the two systems — for example, ~12 Anemoculi that appsample is missing entirely, plus a handful of duplicated or missing markers on either side that no amount of geometry can reconcile.
- **Inazuma and the Easy Breeze Holiday Resort area are handled with their own affine transforms.** appsample doesn't preserve the geographic distance between those island regions and the mainland, so a single global transform misses them. Each region gets its own fit derived from the markers in that area.
- **Markers around Nameless Island are intentionally ignored.** Their positions on appsample don't line up with HoYoLab's geometry at all — no consistent transform lands them correctly — so the region is skipped rather than mis-matched.

## Troubleshooting

- **First popup is slow / shows "Building marker index…"** — the cold build is running. Wait. Subsequent visits use the cache and are instant.
- **A marker shows "No community notes for this point"** — either appsample legitimately has no comments for that marker, or it's in a category where appsample doesn't expose comments (animals, fish, wood, materials, enemies). Not all HoYoLab points have community discussion.
- **A marker shows the wrong content after a game update** — clear localStorage for `act.hoyolab.com` (key: `teyvat-map-enhancer/match-table-v1`) or wait up to 7 days for the auto-refresh. A soft background refresh kicks in after 24h on its own.

## Development

Prerequisites: **Node 24** and **pnpm 10** (pinned via the `packageManager` field in `package.json` — enable [Corepack](https://nodejs.org/api/corepack.html) with `corepack enable` and it'll pick up the right version automatically). The `.node-version` file is picked up by `nvm`, `fnm`, `asdf`, and Volta.

```sh
pnpm install    # install
pnpm test       # run the test suite (vitest, jsdom)
```

The shipped userscript is a **generated artifact**. Edit `userscript/template.user.js` and the lib modules under `scripts/lib/` and `userscript/lib/`, then:

```sh
pnpm run build:userscript   # regenerate userscript/teyvat-map-enhancer.user.js
```

A `pre-commit` git hook (installed automatically by `pnpm install` via [simple-git-hooks](https://github.com/toplenboren/simple-git-hooks)) re-runs the bundler and stages the artifact before each commit, so you don't have to remember. CI also verifies the artifact stays in sync (`git diff --exit-code` after rebuild).

### Other commands

```sh
pnpm run build           # offline: writes data/match-table.json for algorithm debugging
pnpm run format          # prettier --write .
pnpm run format:check    # prettier --check . (also runs in CI)
```

See [AGENTS.md](AGENTS.md) for the architecture, matching algorithm, and conventions.

## Contributing

Commits follow [Conventional Commits](https://www.conventionalcommits.org/) — enforced by `commitlint` in CI. Releases are automated via [release-please](https://github.com/googleapis/release-please) (version bumps, changelog, GitHub Release with the userscript attached as an asset).

## Disclaimer

This userscript surfaces third-party content originating from [appsample.com](https://genshin-impact-map.appsample.com) inside the HoYoLab interactive map. I am not affiliated with appsample.com, do not own it, and have no control over the comments, images, or any other content shown by the overlay. I make no guarantees about that content's accuracy, safety, or appropriateness.

The script itself does not collect, store, or transmit any personal data. It runs entirely in your browser. It does **not** open or render the appsample.com website at any point — it only fetches the public marker dataset and comment/image content from appsample's read-only CDN/API endpoints used by their map app. By using this userscript you are making requests to those endpoints, so appsample's own [privacy policy](https://genshin-impact-map.appsample.com/privacy-policy) may apply to some degree to those requests (e.g., server logs on their side). I am not responsible for any data collected by appsample as a result of this script accessing their endpoints — please review their policy if that matters to you.

This project is not affiliated with, endorsed by, or sponsored by HoYoverse / miHoYo or appsample.com. "Genshin Impact" is a trademark of HoYoverse.

## License

[MIT](LICENSE).
