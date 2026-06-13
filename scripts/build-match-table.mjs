#!/usr/bin/env node
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fetchHoyolabPoints, fetchHoyolabLabelTree } from './lib/fetchHoyolab.mjs';
import { fetchAppsampleMarkers } from './lib/fetchAppsample.mjs';
import { fitAffine, applyAffine, invertAffine, residuals } from './lib/transform.mjs';
import { matchMarkers, typeNumber } from './lib/match.mjs';

const SCHEMA_VERSION = 1;
const OUT_PATH = 'data/match-table.json';
const STATS_PATH = 'data/match-table-stats.md';
const MATCH_DISTANCE_PX = 50; // HoYoLab pixel units; tune after first run.
// Sub-region transforms. Some areas (notably Inazuma on appsample) render the entire
// region at a constant offset from the main Teyvat coord system, so any singleton
// landmark in that region disagrees with the global affine by the same fixed amount.
// We detect this by grouping RANSAC-rejected singletons by hoyo `area_id`: any area
// with ≥ MIN_SUB_ANCHORS rejected pairs that themselves fit a tight sub-affine
// becomes a sub-region transform. During matching we try both global and each
// sub-transform; same-area-restricted candidate search prevents false positives.
const SUB_TRANSFORM_MAPS = new Set([2]);
const MIN_SUB_ANCHORS = 3;
const SUB_FIT_MAX_RESIDUAL = 1e-3; // lng/lat units; a tight fit means real sub-system

// Appsample lumps several distinct hoyo categories together under one type. When an
// appsample marker has one of these types, we let it match any hoyo point whose label_id
// is in the aliased set. Examples confirmed by inspection:
//   - o18 (Seelie): appsample also stores Warming Seelies and Electro Seelies under o18,
//     but hoyo separates them as 18/148/205.
//   - o27 (Ruin Guard): appsample stores Ruin Graders under o27 too; hoyo's 150 is Ruin
//     Grader specifically.
//   - o48 (Pyro Whopperflower): hoyo has zero points labeled 48 on Teyvat, so we route
//     it to the broader Whopperflower group (47, plus 213 Electro Whopperflower).
//   - o395 (Aranara): hoyo has TWO label_ids both named "Aranara" (395 and 424).
//   - o20 (Wooden Shield Mitachurl): hoyo has a single Mitachurl label (149) covering
//     all shield variants.
const APPSAMPLE_TO_HOYO_ALIASES = {
  o18: [18, 148, 205],
  o27: [27, 150],
  o48: [47, 48, 213],
  o395: [395, 424],
  o20: [149],
  // Appsample collapses all 7 regional Shrines of Depths under one type "o8"
  // (display name "Shrine of Depth"). Hoyo splits them by region: Mondstadt(8),
  // Liyue(9), Inazuma(212), Sumeru(411), Fontaine(509), Natlan(577), Borderland(703).
  // This list also matches the bundle's `eb` array exactly.
  o8: [8, 9, 212, 411, 509, 577, 703],
};

// Bounding boxes (in appsample lng/lat) where appsample renders markers in pockets of
// "empty map" with no real geographic anchor — points placed in these zones can't align
// to anything on hoyo. Filter them out at input. Each region may also restrict to
// specific appsample `level` values (e.g., a level=6 pocket but the surface is fine).
// Bounding-box blacklists for appsample regions where markers can't be aligned
// to any geographic anchor. The Mondstadt/Musk Reef pocket sits in the strip
// of water between Mondstadt's eastern shore and Musk Reef itself — appsample
// has ~40 markers there, hoyo has none, so they can never match. Bounds were
// derived from hoyo point 2123 (1590.5, -300.5) ±200 px projected to apps.
const APPSAMPLE_BLACKLIST_REGIONS = {
  2: [
    {
      note: 'Mondstadt / Musk Reef empty pocket — unalignable markers in the open water strip',
      bounds: { lngMin: 0.6421, lngMax: 0.6764, latMin: 0.2081, latMax: 0.2424 },
    },
  ],
};

// Hand-picked anchor pairs for sub-regions where auto-detection (RANSAC-rejected
// singletons) doesn't have enough anchors. Each entry is a (hoyo point id, appsample
// marker id) pair confirmed by the user to be the same in-game point. These aren't
// singletons (e.g., teleport waypoints, statues, oculi exist in many instances), so
// they live in this manual table rather than going through the singleton pipeline.
// The hoyo point's area_id is read from the data to bucket each pair into its region.
const MANUAL_SUB_ANCHORS = {
  2: [
    // Easy Breeze Holiday Resort area (western Teyvat).
    { hoyoId: 85957, appsampleId: 87524, note: 'Statue at Easy Breeze Holiday Resort' },
    { hoyoId: 86022, appsampleId: 87459, note: 'Pyroculus at Easy Breeze Holiday Resort' },
    { hoyoId: 85979, appsampleId: 87502, note: 'Teleport Waypoint at Easy Breeze Holiday Resort' },
  ],
};
// Anchor categories tried in order when deriving a transform for sub-region maps.
// Teleport Waypoints (3) are present on every sub-map; Domains (154) is a fallback
// for maps that have no waypoints. Teyvat (mid=2) uses the auto-singleton + RANSAC
// pipeline instead.
const ANCHOR_CATEGORIES = [3, 154];

// Hoyo top-level group IDs that appsample treats as no-comments domains. Per the
// user, these categories don't expose comments — including bosses (which sit under
// Enemies). The bundle's `monster:em(_,50,ey)` excludes the `ey` boss IDs from the
// *visual* monster category, but that's marker grouping, not comment support.
const NO_COMMENT_GROUP_IDS = new Set([
  50, // Enemies — all of them, including bosses
  60, // Inventory / Materials
  173, // Wood
  232, // Fishing
  273, // Animals
]);

// Maps for which we auto-discover anchors from "singleton categories" — any label_id
// that has exactly one marker on both sides (bosses, unique landmarks). With 20+ such
// pairs, least-squares + outlier rejection lets us survive a few mismatched pairs.
const AUTO_SINGLETON_MAPS = new Set([2]);
// RANSAC parameters for filtering singletons to "actual bosses" (consistent landmarks).
// We try many random 3-pair subsets, compute the affine, count how many of the other
// singletons agree (residual <= INLIER_TOL_LNGLAT). The subset with the most inliers
// wins; we then refit affine using all inliers. This rejects quest NPCs, moving NPCs,
// and other "singletons" that aren't actually unique landmarks.
const RANSAC_ITERATIONS = 2000;
// Tolerance in lng/lat units. ≈4.3e-3 lng = ~50 hoyo pixels at the global scale.
const INLIER_TOL_LNGLAT = 5e-3;
// label_id used to validate the derived transform (project appsample markers through the
// inverse and report nearest-neighbor distance to a same-category hoyo point). Teleport
// Waypoints are dense and well-distributed across every map, so they make a good probe.
const VALIDATE_LABEL_ID = 3;

async function main() {
  console.log('Fetching appsample markers...');
  const appsAll = await fetchAppsampleMarkers();
  console.log(`  ${appsAll.length} markers across all maps`);

  // Auto-discover: every distinct mid present in the appsample data.
  const mids = [...new Set(appsAll.map((m) => m.mid))].sort((a, b) => a - b);
  console.log(`Appsample mids present: ${mids.join(', ')}`);

  const result = {
    schema_version: SCHEMA_VERSION,
    built_at: new Date().toISOString(),
    transforms: {},
    matches: {},
    stats_per_map: {},
  };
  const statsLines = ['# Match-table build stats', `Built: ${result.built_at}`, ''];

  for (const mid of mids) {
    console.log(`\n--- mid=${mid} (assuming HoYoLab map_id=${mid}) ---`);
    const allForMid = appsAll.filter((m) => m.mid === mid);
    // We need labels first to apply the per-category comment-support filter.
    const labelNames =
      mid === 2
        ? await fetchHoyolabLabelTree(mid).catch((e) => {
            console.warn('  label tree fetch failed:', e.message);
            return new Map();
          })
        : new Map();
    const blacklist = APPSAMPLE_BLACKLIST_REGIONS[mid];
    let droppedNoComments = 0,
      droppedBlacklist = 0;
    const apps =
      labelNames.size > 0
        ? allForMid.filter((m) => {
            if (!appsampleSupportsComments(m, labelNames)) {
              droppedNoComments++;
              return false;
            }
            if (isBlacklisted(m, blacklist)) {
              droppedBlacklist++;
              return false;
            }
            return true;
          })
        : allForMid;
    if (droppedNoComments > 0 || droppedBlacklist > 0) {
      const parts = [];
      if (droppedNoComments) {
        parts.push(`${droppedNoComments} from no-comment categories`);
      }
      if (droppedBlacklist) {
        parts.push(`${droppedBlacklist} from blacklisted regions`);
      }
      console.log(`  Appsample markers: ${apps.length} (filtered out ${parts.join(', ')})`);
    } else {
      console.log(`  Appsample markers: ${apps.length}`);
    }

    let hoyo;
    try {
      hoyo = await fetchHoyolabPoints(mid);
    } catch (err) {
      console.warn(`  HoYoLab fetch failed: ${err.message}; skipping map`);
      statsLines.push(`## map_id=${mid}`, '', `- skipped: ${err.message}`, '');
      continue;
    }
    if (hoyo.length === 0) {
      console.warn(`  HoYoLab returned 0 points; skipping map`);
      statsLines.push(`## map_id=${mid}`, '', `- skipped: HoYoLab returned 0 points`, '');
      continue;
    }
    console.log(`  HoYoLab points: ${hoyo.length}`);

    let transform,
      rejected = null;
    try {
      if (AUTO_SINGLETON_MAPS.has(mid)) {
        const out = deriveTransformFromSingletons(hoyo, apps, labelNames);
        transform = out.transform;
        rejected = out.rejected;
      } else {
        transform = deriveTransform(mid, hoyo, apps, labelNames);
      }
    } catch (err) {
      console.warn(`  transform derivation failed: ${err.message}; skipping map`);
      statsLines.push(
        `## map_id=${mid}`,
        '',
        `- skipped: transform derivation failed (${err.message})`,
        ''
      );
      continue;
    }
    result.transforms[mid] = transform;
    logTransformQuality(transform, hoyo, apps, VALIDATE_LABEL_ID);

    let subTransforms = new Map();
    if (SUB_TRANSFORM_MAPS.has(mid)) {
      const manualSub = resolveManualSubAnchors(MANUAL_SUB_ANCHORS[mid], hoyo, apps);
      const allSubAnchors = [...(rejected ?? []), ...manualSub];
      if (allSubAnchors.length) {
        subTransforms = fitSubTransforms(allSubAnchors, labelNames);
      }
    }

    const { matches, unmatched } =
      subTransforms.size > 0
        ? matchMarkersWithSubTransforms({
            globalTransform: transform,
            subTransforms,
            hoyoPoints: hoyo,
            appsampleMarkers: apps,
            maxDistance: MATCH_DISTANCE_PX,
          })
        : matchMarkers({
            transform,
            hoyoPoints: hoyo,
            appsampleMarkers: apps,
            maxDistance: MATCH_DISTANCE_PX,
          });
    if (subTransforms.size > 0) {
      console.log(
        `  match (global + ${subTransforms.size} sub-transforms): ${Object.keys(matches).length} pairs`
      );
    }
    // Merge into the flat global `matches` map. HoYoLab point IDs appear to come from a
    // global auto-increment; warn loudly if they collide so we know to switch the schema.
    for (const [hoyoId, value] of Object.entries(matches)) {
      if (result.matches[hoyoId]) {
        console.warn(
          `  COLLISION: hoyo_id ${hoyoId} already mapped (existing=${JSON.stringify(result.matches[hoyoId])}, new=${JSON.stringify(value)} from map ${mid})`
        );
      }
      result.matches[hoyoId] = value;
    }
    if (mid === 2) {
      dumpUnmatched(transform, subTransforms, hoyo, apps, unmatched, matches, labelNames);
    }
    const stats = summarize(hoyo, apps, matches, unmatched);
    result.stats_per_map[mid] = stats;
    console.log(
      `  Matched: ${stats.matched} / ${apps.length} (${((stats.matched / apps.length) * 100).toFixed(1)}%)`
    );
    console.log(`  Unmatched reasons:`, stats.unmatched_reasons);
    statsLines.push(
      `## map_id=${mid}`,
      '',
      `- HoYoLab points: ${hoyo.length}`,
      `- Appsample markers: ${apps.length}`,
      `- Matched: ${stats.matched} (${((stats.matched / apps.length) * 100).toFixed(1)}%)`,
      `- Unmatched reasons: ${JSON.stringify(stats.unmatched_reasons)}`,
      ''
    );
  }

  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, JSON.stringify(result));
  writeFileSync(STATS_PATH, statsLines.join('\n'));
  const totalMatched = Object.keys(result.matches).length;
  console.log(`\nTotal matches across all maps: ${totalMatched}`);
  console.log(
    `Wrote ${OUT_PATH} (${(Buffer.byteLength(JSON.stringify(result)) / 1024).toFixed(0)} KB)`
  );
  console.log(`Wrote ${STATS_PATH}`);
}

/**
 * Derive an affine transform for one map.
 *  1. If this map is in AUTO_SINGLETON_MAPS, find every label_id with exactly one
 *     marker on both sides (bosses, unique landmarks) and fit affine across all of
 *     them with iterative outlier rejection. With ≥20 such anchors we get strong
 *     least-squares averaging and survive a few pair mismatches.
 *  2. Otherwise fall back to category-based greedy pairing across ANCHOR_CATEGORIES
 *     (the existing path that works for sub-region maps).
 */
function deriveTransform(mid, hoyoPoints, appsampleMarkers, labelNames = new Map()) {
  if (AUTO_SINGLETON_MAPS.has(mid)) {
    return deriveTransformFromSingletons(hoyoPoints, appsampleMarkers, labelNames).transform;
  }
  for (const labelId of ANCHOR_CATEGORIES) {
    const hoyoAnchors = hoyoPoints.filter((p) => p.label_id === labelId);
    const appsAnchors = appsampleMarkers.filter((m) => typeNumber(m.type) === labelId);
    if (hoyoAnchors.length < 3 || appsAnchors.length < 3) {
      console.log(
        `  anchor category ${labelId}: too few (hoyo=${hoyoAnchors.length}, apps=${appsAnchors.length}) — trying next`
      );
      continue;
    }
    const result = pairAndFit(hoyoAnchors, appsAnchors);
    if (result) {
      console.log(
        `  using anchor category ${labelId}: ${hoyoAnchors.length}/${appsAnchors.length} candidates, ${result.pairs} paired, residual median=${result.residual.median.toExponential(2)}`
      );
      return result.transform;
    }
    console.log(`  anchor category ${labelId}: pairing failed — trying next`);
  }
  throw new Error(
    `no anchor category in [${ANCHOR_CATEGORIES.join(',')}] yielded a usable transform`
  );
}

/**
 * Try both y-orientations; for each, pair by greedy nearest-in-unit-square then fit affine;
 * return whichever orientation gives lower median residual.
 */
function pairAndFit(hoyoAnchors, appsAnchors) {
  let best = null;
  for (const yFlip of [false, true]) {
    const hoyoN = normalize(
      hoyoAnchors,
      (p) => p.x_pos,
      (p) => p.y_pos
    );
    const appsN = normalize(
      appsAnchors,
      (m) => m.lng,
      (m) => (yFlip ? -m.lat : m.lat)
    );
    const taken = new Set();
    const pairs = [];
    for (const h of hoyoN) {
      let pick = null;
      for (const a of appsN) {
        if (taken.has(a.p.id)) {
          continue;
        }
        const d = Math.hypot(h.nx - a.nx, h.ny - a.ny);
        if (!pick || d < pick.d) {
          pick = { a, d };
        }
      }
      if (pick) {
        taken.add(pick.a.p.id);
        pairs.push({ x: h.p.x_pos, y: h.p.y_pos, lng: pick.a.p.lng, lat: pick.a.p.lat });
      }
    }
    if (pairs.length < 3) {
      continue;
    }
    const transform = fitAffine(pairs);
    const r = residuals(transform, pairs);
    if (!best || r.median < best.residual.median) {
      best = { transform, residual: r, pairs: pairs.length, yFlip };
    }
  }
  return best;
}

function normalize(items, getX, getY) {
  const xs = items.map(getX),
    ys = items.map(getY);
  const xmin = Math.min(...xs),
    xmax = Math.max(...xs);
  const ymin = Math.min(...ys),
    ymax = Math.max(...ys);
  return items.map((p) => ({
    p,
    nx: (getX(p) - xmin) / (xmax - xmin || 1),
    ny: (getY(p) - ymin) / (ymax - ymin || 1),
  }));
}

/**
 * Find label_ids that have exactly one marker on each side. Returns array of paired
 * {labelId, h, a} where h is the hoyo point and a the appsample marker.
 */
function findSingletonAnchors(hoyoPoints, appsampleMarkers) {
  const hoyoBuckets = new Map();
  for (const p of hoyoPoints) {
    const arr = hoyoBuckets.get(p.label_id);
    if (arr) {
      arr.push(p);
    } else {
      hoyoBuckets.set(p.label_id, [p]);
    }
  }
  const appsBuckets = new Map();
  for (const m of appsampleMarkers) {
    const id = typeNumber(m.type);
    if (id === null) {
      continue;
    }
    const arr = appsBuckets.get(id);
    if (arr) {
      arr.push(m);
    } else {
      appsBuckets.set(id, [m]);
    }
  }
  const singletons = [];
  for (const [labelId, hoyoArr] of hoyoBuckets) {
    if (hoyoArr.length !== 1) {
      continue;
    }
    const appsArr = appsBuckets.get(labelId);
    if (!appsArr || appsArr.length !== 1) {
      continue;
    }
    singletons.push({ labelId, h: hoyoArr[0], a: appsArr[0] });
  }
  return singletons;
}

function deriveTransformFromSingletons(hoyoPoints, appsampleMarkers, labelNames) {
  const candidates = findSingletonAnchors(hoyoPoints, appsampleMarkers);
  console.log(
    `  found ${candidates.length} singleton categories (label_id with exactly 1 marker on both sides)`
  );
  if (candidates.length < 3) {
    throw new Error(`only ${candidates.length} singleton anchors — need ≥3 for affine`);
  }

  const pairs = candidates.map((c) => ({
    x: c.h.x_pos,
    y: c.h.y_pos,
    lng: c.a.lng,
    lat: c.a.lat,
    _labelId: c.labelId,
    _areaId: c.h.area_id,
  }));

  // RANSAC: random 3-pair subsets, pick the transform with most inliers.
  let best = { transform: null, inliers: [], inlierIds: new Set() };
  for (let iter = 0; iter < RANSAC_ITERATIONS; iter++) {
    const sample = pickRandomThree(pairs);
    if (areCollinear(sample)) {
      continue;
    }
    let candidate;
    try {
      candidate = fitAffine(sample);
    } catch {
      continue;
    }
    const inliers = pairs.filter((p) => {
      const proj = applyAffine(candidate, p.x, p.y);
      return Math.hypot(proj.lng - p.lng, proj.lat - p.lat) <= INLIER_TOL_LNGLAT;
    });
    if (inliers.length > best.inliers.length) {
      best = { transform: candidate, inliers, inlierIds: new Set(inliers.map((p) => p._labelId)) };
    }
  }
  console.log(
    `  RANSAC: best subset has ${best.inliers.length}/${pairs.length} inliers (tol=${INLIER_TOL_LNGLAT.toExponential()})`
  );
  if (best.inliers.length < 3) {
    throw new Error(`RANSAC found no consensus transform`);
  }

  // Refit using all inliers via least-squares.
  const transform = fitAffine(best.inliers);
  const r = residuals(transform, best.inliers);
  console.log(
    `  refit on ${best.inliers.length} inliers: residual median=${r.median.toExponential(2)}, max=${r.max.toExponential(2)}`
  );

  // Log rejected singletons with the disagreement distance in HoYoLab pixels: how far
  // the consensus affine's prediction lands from the actual paired hoyo coords.
  // Small (<200 px) → likely same landmark, slightly different curated pixel.
  // Large (>1000 px) → likely a different real-world point that just shares the label_id.
  const rejected = pairs.filter((p) => !best.inlierIds.has(p._labelId));
  if (rejected.length > 0) {
    // appsample lng/lat → hoyo px scale ≈ 1/8.59e-5 ≈ 11600 px per lng unit.
    // We compute residual in lng/lat then convert: residual * (1/scale) ≈ pixels.
    // Cleaner: project the appsample coord into hoyo space via inverse global, compare.
    const inv = invertAffine(transform);
    const detailed = rejected
      .map((p) => {
        const proj = applyAffine(inv, p.lng, p.lat);
        const distPx = Math.hypot(proj.lng - p.x, proj.lat - p.y);
        return {
          name: labelNames.get(p._labelId)?.name ?? `id ${p._labelId}`,
          distPx,
          hoyoX: p.x,
          hoyoY: p.y,
          lng: p.lng,
          lat: p.lat,
        };
      })
      .sort((a, b) => a.distPx - b.distPx);
    console.log(
      `  RANSAC rejected ${rejected.length} singletons (disagreement in hoyo px between predicted and actual position):`
    );
    for (const d of detailed) {
      console.log(
        `     ${d.name.padEnd(36)} d=${d.distPx.toFixed(0).padStart(5)} px  hoyo=(${d.hoyoX.toFixed(0)}, ${d.hoyoY.toFixed(0)})  apps=(${d.lng.toFixed(4)}, ${d.lat.toFixed(4)})`
      );
    }
  }
  return {
    transform,
    anchors: best.inliers,
    rejected: pairs.filter((p) => !best.inlierIds.has(p._labelId)),
  };
}

/**
 * Resolve hand-picked (hoyoPointId, appsampleMarkerId) pairs into the same {x, y, lng,
 * lat, _labelId, _areaId} shape that fitSubTransforms expects, so they can be merged
 * with the auto-detected rejected singletons. Throws loudly if any id can't be found —
 * a stale id should fail the build, not silently degrade the fit.
 */
function resolveManualSubAnchors(config, hoyoPoints, appsampleMarkers) {
  if (!config || !config.length) {
    return [];
  }
  const hoyoById = new Map(hoyoPoints.map((p) => [p.id, p]));
  const appsById = new Map(appsampleMarkers.map((m) => [m.id, m]));
  return config.map((cfg) => {
    const h = hoyoById.get(cfg.hoyoId);
    const a = appsById.get(cfg.appsampleId);
    if (!h) {
      throw new Error(
        `manual sub-anchor "${cfg.note ?? ''}": hoyo id ${cfg.hoyoId} not found in this map`
      );
    }
    if (!a) {
      throw new Error(
        `manual sub-anchor "${cfg.note ?? ''}": appsample id ${cfg.appsampleId} not found in this map`
      );
    }
    console.log(
      `    manual sub-anchor: ${cfg.note ?? ''}  hoyo id=${h.id} label=${h.label_id} area=${h.area_id} (${h.x_pos.toFixed(0)}, ${h.y_pos.toFixed(0)})  ↔  appsample id=${a.id} type=${a.type} (${a.lng.toFixed(4)}, ${a.lat.toFixed(4)})`
    );
    return {
      x: h.x_pos,
      y: h.y_pos,
      lng: a.lng,
      lat: a.lat,
      _labelId: h.label_id,
      _areaId: h.area_id,
    };
  });
}

/**
 * Group RANSAC-rejected singletons by hoyo `area_id`; for each area with enough rejected
 * anchors that themselves fit a tight affine, register a sub-region transform. This
 * captures cases like appsample rendering Inazuma at a constant offset relative to the
 * rest of Teyvat — every Inazuma landmark misses the global affine by the same vector,
 * which collapses into a clean sub-affine when fitted in isolation.
 */
function fitSubTransforms(rejected, labelNames) {
  const byArea = new Map();
  for (const p of rejected) {
    if (p._areaId == null) {
      continue;
    }
    const arr = byArea.get(p._areaId);
    if (arr) {
      arr.push(p);
    } else {
      byArea.set(p._areaId, [p]);
    }
  }
  const subTransforms = new Map();
  for (const [area, pairs] of [...byArea].sort((a, b) => a[0] - b[0])) {
    if (pairs.length < MIN_SUB_ANCHORS) {
      console.log(
        `  sub-transform: area=${area} has only ${pairs.length} rejected anchors (<${MIN_SUB_ANCHORS}); skipping`
      );
      continue;
    }
    let t;
    try {
      t = fitAffine(pairs);
    } catch (e) {
      console.warn(`  sub-transform: area=${area} fit failed: ${e.message}`);
      continue;
    }
    const r = residuals(t, pairs);
    if (r.median > SUB_FIT_MAX_RESIDUAL) {
      console.log(
        `  sub-transform: area=${area} (${pairs.length} anchors) too loose, residual median=${r.median.toExponential(2)}; skipping`
      );
      continue;
    }
    const names = pairs.map((p) => labelNames.get(p._labelId)?.name ?? `id ${p._labelId}`);
    console.log(
      `  sub-transform: area=${area} (${pairs.length} anchors), residual median=${r.median.toExponential(2)}, max=${r.max.toExponential(2)}`
    );
    console.log(`     anchors: ${names.join(', ')}`);
    subTransforms.set(area, t);
  }
  return subTransforms;
}

function pickRandomThree(pairs) {
  const n = pairs.length;
  const i = Math.floor(Math.random() * n);
  let j = Math.floor(Math.random() * n);
  while (j === i) {
    j = Math.floor(Math.random() * n);
  }
  let k = Math.floor(Math.random() * n);
  while (k === i || k === j) {
    k = Math.floor(Math.random() * n);
  }
  return [pairs[i], pairs[j], pairs[k]];
}

function areCollinear(three) {
  const [a, b, c] = three;
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return Math.abs(cross) < 1e-3;
}

function logTransformQuality(transform, hoyoPoints, appsampleMarkers, labelId) {
  const hoyoBucket = hoyoPoints.filter((p) => p.label_id === labelId);
  const appsBucket = appsampleMarkers.filter((m) => typeNumber(m.type) === labelId);
  if (hoyoBucket.length === 0 || appsBucket.length === 0) {
    console.log(
      `  validation skipped: label_id=${labelId} not present (hoyo=${hoyoBucket.length}, apps=${appsBucket.length})`
    );
    return;
  }
  const inv = invertAffine(transform);
  const dists = appsBucket.map((m) => {
    const proj = applyAffine(inv, m.lng, m.lat);
    let best = Infinity;
    for (const h of hoyoBucket) {
      const d = Math.hypot(h.x_pos - proj.lng, h.y_pos - proj.lat);
      if (d < best) {
        best = d;
      }
    }
    return best;
  });
  dists.sort((a, b) => a - b);
  const median = dists[dists.length >> 1];
  const p90 = dists[Math.floor(dists.length * 0.9)];
  const within50 = dists.filter((d) => d <= 50).length;
  console.log(
    `  validation (label_id=${labelId}, n=${dists.length}): NN distance median=${median.toFixed(1)}px, p90=${p90.toFixed(1)}px, within ${MATCH_DISTANCE_PX}px=${within50} (${((within50 / dists.length) * 100).toFixed(1)}%)`
  );
}

/**
 * Resolve an appsample type string ("o<N>") to the set of hoyo label_ids to consider
 * as candidate matches. Most types map to their own numeric id; entries in
 * APPSAMPLE_TO_HOYO_ALIASES expand to multiple hoyo categories.
 */
function candidateLabelIds(type) {
  const alias = APPSAMPLE_TO_HOYO_ALIASES[type];
  if (alias) {
    return alias;
  }
  const n = typeNumber(type);
  return n === null ? [] : [n];
}

/**
 * Per-category comment-support rule. Markers in the natural-resource / wildlife /
 * monster groups don't have comment threads on appsample; including them in our
 * match table buys us nothing (the userscript would always render an empty popup).
 * Honors APPSAMPLE_TO_HOYO_ALIASES so aliased types (e.g. o20 routed to Mitachurl)
 * get filtered through their alias label_ids' groups.
 */
function appsampleSupportsComments(marker, labelTree) {
  const labelIds = candidateLabelIds(marker.type);
  if (labelIds.length === 0) {
    return true;
  }
  for (const labelId of labelIds) {
    const entry = labelTree?.get(labelId);
    if (entry && NO_COMMENT_GROUP_IDS.has(entry.groupId)) {
      return false;
    }
  }
  return true;
}

/** True if a marker falls inside any blacklisted bounding box (with optional level filter). */
function isBlacklisted(marker, regions) {
  if (!regions || !regions.length) {
    return false;
  }
  for (const r of regions) {
    if (r.levels && !r.levels.includes(marker.level ?? 0)) {
      continue;
    }
    const b = r.bounds;
    if (
      marker.lng >= b.lngMin &&
      marker.lng <= b.lngMax &&
      marker.lat >= b.latMin &&
      marker.lat <= b.latMax
    ) {
      return true;
    }
  }
  return false;
}

function matchMarkersWithSubTransforms({
  globalTransform,
  subTransforms,
  hoyoPoints,
  appsampleMarkers,
  maxDistance,
}) {
  const byLabel = new Map();
  const byAreaLabel = new Map();
  for (const p of hoyoPoints) {
    const a1 = byLabel.get(p.label_id);
    if (a1) {
      a1.push(p);
    } else {
      byLabel.set(p.label_id, [p]);
    }
    const k = `${p.area_id}|${p.label_id}`;
    const a2 = byAreaLabel.get(k);
    if (a2) {
      a2.push(p);
    } else {
      byAreaLabel.set(k, [p]);
    }
  }
  const globalInv = invertAffine(globalTransform);
  const subInversions = [...subTransforms].map(([area, t]) => ({ area, inv: invertAffine(t) }));

  // For each marker, collect every in-range candidate hoyo (across global + sub-transforms).
  // We then greedy-assign across the full candidate pool sorted by distance, so a marker
  // whose best is taken can fall back to its second/third-best instead of being rejected.
  const allCandidates = [];
  const candidatesByMarker = new Map();
  const noHoyoLabel = [];
  for (const m of appsampleMarkers) {
    const labelIds = candidateLabelIds(m.type);
    const liveLabels = labelIds.filter((id) => byLabel.has(id));
    if (liveLabels.length === 0) {
      noHoyoLabel.push(m);
      continue;
    }
    const seen = new Map(); // hoyoId -> best distance from any transform
    const gProj = applyAffine(globalInv, m.lng, m.lat);
    for (const labelId of liveLabels) {
      for (const h of byLabel.get(labelId)) {
        const d = Math.hypot(h.x_pos - gProj.lng, h.y_pos - gProj.lat);
        if (d <= maxDistance && (seen.get(h.id) ?? Infinity) > d) {
          seen.set(h.id, d);
        }
      }
      for (const { area, inv } of subInversions) {
        const bucket = byAreaLabel.get(`${area}|${labelId}`);
        if (!bucket) {
          continue;
        }
        const proj = applyAffine(inv, m.lng, m.lat);
        for (const h of bucket) {
          const d = Math.hypot(h.x_pos - proj.lng, h.y_pos - proj.lat);
          if (d <= maxDistance && (seen.get(h.id) ?? Infinity) > d) {
            seen.set(h.id, d);
          }
        }
      }
    }
    if (seen.size === 0) {
      candidatesByMarker.set(m.id, []);
      continue;
    }
    const cands = [...seen].map(([hoyoId, distance]) => ({ marker: m, hoyoId, distance }));
    candidatesByMarker.set(
      m.id,
      cands.map((c) => ({ hoyoId: c.hoyoId, distance: c.distance }))
    );
    allCandidates.push(...cands);
  }
  allCandidates.sort((a, b) => a.distance - b.distance);

  const matches = {};
  const takenHoyo = new Set();
  const matchedMarkers = new Set();
  for (const c of allCandidates) {
    if (takenHoyo.has(c.hoyoId) || matchedMarkers.has(c.marker.id)) {
      continue;
    }
    matches[c.hoyoId] = [c.marker.id, c.marker.type];
    takenHoyo.add(c.hoyoId);
    matchedMarkers.add(c.marker.id);
  }

  const unmatched = noHoyoLabel.map((m) => ({
    appsample_id: m.id,
    type: m.type,
    reason: 'no_hoyo_label',
  }));
  for (const m of appsampleMarkers) {
    if (matchedMarkers.has(m.id)) {
      continue;
    }
    if (noHoyoLabel.includes(m)) {
      continue;
    }
    const cands = candidatesByMarker.get(m.id) ?? [];
    if (cands.length === 0) {
      unmatched.push({ appsample_id: m.id, type: m.type, reason: 'no_candidate_in_range' });
    } else {
      // Every candidate hoyo for this marker was claimed by a closer marker.
      unmatched.push({
        appsample_id: m.id,
        type: m.type,
        reason: 'hoyo_already_taken',
        wanted: cands.slice(0, 3).map((c) => ({ hoyoId: c.hoyoId, d: c.distance })),
      });
    }
  }
  return { matches, unmatched };
}

/**
 * Comprehensive dump of every unmatched marker, grouped by reason, so we can chase 100%.
 *
 *  - no_hoyo_label: appsample categories that don't exist in HoYoLab's label tree.
 *    These can never match; listing them lets us decide whether to accept the loss.
 *  - hoyo_already_taken: markers whose every in-range hoyo candidate was claimed by a
 *    closer marker. We list the candidates they wanted and who took the top pick — if
 *    a contested hoyo has multiple appsample markers competing, the data may have a
 *    duplicate or the threshold needs tuning in that area.
 *  - no_candidate_in_range: no same-label hoyo within MATCH_DISTANCE_PX under any
 *    transform. Most are level≥3 (underground/abyss layers with their own coord
 *    system); the level=0 cases are real misses worth a closer look.
 */
function dumpUnmatched(
  globalTransform,
  subTransforms,
  hoyoPoints,
  appsampleMarkers,
  unmatched,
  matches,
  labelNames
) {
  const nameOf = (id) => labelNames.get(id)?.name ?? `(id ${id})`;
  const groupOf = (id) => labelNames.get(id)?.parent ?? '?';
  const appsById = new Map(appsampleMarkers.map((m) => [m.id, m]));
  const reverseMatches = new Map(); // hoyoId -> matched appsample id
  for (const [hid, [aid]] of Object.entries(matches)) {
    reverseMatches.set(Number(hid), aid);
  }

  // After filtering at input, every unmatched here already supports comments — but
  // recompute defensively so the diagnostic stays honest if filtering is bypassed.
  const annotated = unmatched.map((u) => ({
    ...u,
    _supportsComments: appsampleSupportsComments(appsById.get(u.appsample_id) ?? {}, labelNames),
  }));
  const supportsCount = annotated.filter((u) => u._supportsComments).length;
  const dropCount = annotated.length - supportsCount;
  console.log(
    `\n  unmatched total=${annotated.length}: ${supportsCount} real misses, ${dropCount} non-comment-supporting markers that slipped through`
  );

  const byReason = { no_hoyo_label: [], hoyo_already_taken: [], no_candidate_in_range: [] };
  for (const u of annotated) {
    if (!u._supportsComments) {
      continue;
    } // skip — these are losses we don't care about
    (byReason[u.reason] ??= []).push(u);
  }

  // ------ no_hoyo_label ------
  console.log(`\n  ── unmatched: no_hoyo_label (n=${byReason.no_hoyo_label.length}) ──`);
  for (const u of byReason.no_hoyo_label) {
    const m = appsById.get(u.appsample_id);
    const id = typeNumber(u.type);
    console.log(
      `     apps id=${u.appsample_id} type=${u.type} [${nameOf(id)}] level=${m?.level} (${m?.lng.toFixed(4)}, ${m?.lat.toFixed(4)})`
    );
  }

  // ------ hoyo_already_taken ------
  console.log(`\n  ── unmatched: hoyo_already_taken (n=${byReason.hoyo_already_taken.length}) ──`);
  console.log(
    `     each line shows the marker, its top candidate hoyo points (with distance), and which appsample marker took the top pick`
  );
  for (const u of byReason.hoyo_already_taken) {
    const m = appsById.get(u.appsample_id);
    const id = typeNumber(u.type);
    const wantedStr = u.wanted
      .map((w) => {
        const winner = reverseMatches.get(w.hoyoId);
        return `hoyo ${w.hoyoId}@${w.d.toFixed(0)}px${winner != null ? ` (taken by apps ${winner})` : ''}`;
      })
      .join(' | ');
    console.log(
      `     apps id=${u.appsample_id} type=${u.type} [${nameOf(id)}] level=${m?.level} → ${wantedStr}`
    );
  }

  // ------ no_candidate_in_range ------
  console.log(
    `\n  ── unmatched: no_candidate_in_range (n=${byReason.no_candidate_in_range.length}) ──`
  );
  // Pre-compute, per marker, its nearest same-label hoyo (across all transforms) for context.
  const inversions = [
    ['global', invertAffine(globalTransform)],
    ...[...subTransforms].map(([a, t]) => [`area=${a}`, invertAffine(t)]),
  ];
  const buckets = new Map();
  for (const p of hoyoPoints) {
    const arr = buckets.get(p.label_id);
    if (arr) {
      arr.push(p);
    } else {
      buckets.set(p.label_id, [p]);
    }
  }
  // Group by parent → category for readability.
  const byCategoryParent = new Map();
  for (const u of byReason.no_candidate_in_range) {
    const m = appsById.get(u.appsample_id);
    const id = typeNumber(u.type);
    const labelIds = candidateLabelIds(u.type);
    let best = null,
      bestVia = null;
    for (const [via, inv] of inversions) {
      const proj = applyAffine(inv, m.lng, m.lat);
      for (const lid of labelIds) {
        for (const h of buckets.get(lid) ?? []) {
          const d = Math.hypot(h.x_pos - proj.lng, h.y_pos - proj.lat);
          if (!best || d < best.d) {
            best = { h, d };
            bestVia = via;
          }
        }
      }
    }
    const parent = groupOf(id);
    const arr = byCategoryParent.get(parent) ?? [];
    arr.push({ u, m, id, best, bestVia });
    byCategoryParent.set(parent, arr);
  }
  for (const [parent, items] of [...byCategoryParent].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`     [${parent}] (${items.length})`);
    for (const { u, m, id, best, bestVia } of items.sort(
      (a, b) => (a.best?.d ?? Infinity) - (b.best?.d ?? Infinity)
    )) {
      const hStr = best
        ? `nearest hoyo id=${best.h.id} area=${best.h.area_id} z=${best.h.z_level} via ${bestVia}, d=${best.d.toFixed(0)}px`
        : '(no same-label hoyo at all)';
      console.log(
        `        apps id=${u.appsample_id} type=${u.type} [${nameOf(id)}] level=${m?.level} (${m?.lng.toFixed(4)}, ${m?.lat.toFixed(4)})  →  ${hStr}`
      );
    }
  }
}

function summarize(hoyo, apps, matches, unmatched) {
  const reasons = {};
  for (const u of unmatched) {
    reasons[u.reason] = (reasons[u.reason] ?? 0) + 1;
  }
  return {
    hoyo_count: hoyo.length,
    appsample_count: apps.length,
    matched: Object.keys(matches).length,
    unmatched: unmatched.length,
    unmatched_reasons: reasons,
  };
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
