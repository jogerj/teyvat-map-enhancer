import { applyAffine, invertAffine } from './transform.mjs';

export function typeNumber(type) {
  if (typeof type !== 'string' || !type.startsWith('o')) {
    return null;
  }
  const n = Number(type.slice(1));
  return Number.isFinite(n) ? n : null;
}

export function bucketByLabel(points) {
  const m = new Map();
  for (const p of points) {
    const arr = m.get(p.label_id);
    if (arr) {
      arr.push(p);
    } else {
      m.set(p.label_id, [p]);
    }
  }
  return m;
}

/**
 * Category-bucketed nearest-neighbor matching.
 *
 * Strategy: for each appsample marker, transform its (lng,lat) BACK to hoyo pixel space,
 * then linearly scan the hoyo bucket of its category. Return the closest hoyo point
 * within `maxDistance` (in hoyo pixel units). Ensures each hoyo point is used at most once
 * — sort candidates by distance and assign greedily, smallest first.
 *
 * @param {object} args
 * @param {{a,b,c,d,tx,ty:number}} args.transform — hoyo (x_pos,y_pos) → appsample (lng,lat)
 * @param {Array} args.hoyoPoints
 * @param {Array} args.appsampleMarkers
 * @param {number} args.maxDistance — in HOYO pixel units
 * @returns {{matches: {[hoyoId:string]: [appsampleId:number, type:string]}, unmatched: Array}}
 */
export function matchMarkers({ transform, hoyoPoints, appsampleMarkers, maxDistance }) {
  const buckets = bucketByLabel(hoyoPoints);
  const inverse = invertAffine(transform);

  // Build all (appsampleMarker, candidateHoyoPoint, distance) tuples within threshold.
  const candidates = [];
  const unmatched = [];

  for (const m of appsampleMarkers) {
    const labelId = typeNumber(m.type);
    if (labelId === null || !buckets.has(labelId)) {
      unmatched.push({ appsample_id: m.id, type: m.type, reason: 'no_hoyo_label' });
      continue;
    }
    const hoyoXY = applyAffine(inverse, m.lng, m.lat); // hoyoXY.lng/lat is actually x/y now (variable reuse)
    const ax = hoyoXY.lng,
      ay = hoyoXY.lat;
    let best = null;
    for (const h of buckets.get(labelId)) {
      const d = Math.hypot(h.x_pos - ax, h.y_pos - ay);
      if (d <= maxDistance && (!best || d < best.d)) {
        best = { h, d };
      }
    }
    if (!best) {
      unmatched.push({ appsample_id: m.id, type: m.type, reason: 'no_candidate_in_range' });
    } else {
      candidates.push({ marker: m, hoyoId: best.h.id, distance: best.d });
    }
  }

  // Greedy assignment: sort by distance asc, take if hoyoId still free.
  candidates.sort((a, b) => a.distance - b.distance);
  const matches = {};
  const taken = new Set();
  for (const c of candidates) {
    if (taken.has(c.hoyoId)) {
      unmatched.push({
        appsample_id: c.marker.id,
        type: c.marker.type,
        reason: 'hoyo_already_taken',
      });
      continue;
    }
    matches[c.hoyoId] = [c.marker.id, c.marker.type];
    taken.add(c.hoyoId);
  }

  return { matches, unmatched };
}
