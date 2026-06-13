import { describe, it, expect } from 'vitest';
import { typeNumber, bucketByLabel, matchMarkers } from '../scripts/lib/match.mjs';

describe('typeNumber', () => {
  it("strips the 'o' prefix from a type string", () => {
    expect(typeNumber('o3')).toBe(3);
    expect(typeNumber('o174')).toBe(174);
  });
  it('returns null for unknown prefixes', () => {
    expect(typeNumber('e62')).toBeNull();
    expect(typeNumber('weird')).toBeNull();
  });
});

describe('bucketByLabel', () => {
  it('groups points by label_id', () => {
    const pts = [
      { id: 1, label_id: 3 },
      { id: 2, label_id: 3 },
      { id: 3, label_id: 5 },
    ];
    const b = bucketByLabel(pts);
    expect(b.get(3).length).toBe(2);
    expect(b.get(5).length).toBe(1);
  });
});

describe('matchMarkers', () => {
  const transform = { a: 1, b: 0, tx: 0, c: 0, d: 1, ty: 0 }; // identity
  // hoyo points already in (x_pos, y_pos) which == (lng, lat) under identity transform
  const hoyoPoints = [
    { id: 100, label_id: 3, x_pos: 0, y_pos: 0 },
    { id: 101, label_id: 3, x_pos: 5, y_pos: 5 },
    { id: 102, label_id: 5, x_pos: 0.1, y_pos: 0.1 },
  ];

  it('matches each appsample marker to nearest same-category hoyo point within threshold', () => {
    const apps = [
      { id: 200, type: 'o3', mid: 2, lng: 0.05, lat: 0.05 }, // close to hoyo 100
      { id: 201, type: 'o3', mid: 2, lng: 5.1, lat: 5.0 }, // close to hoyo 101
      { id: 202, type: 'o5', mid: 2, lng: 0.1, lat: 0.1 }, // exact match hoyo 102
      { id: 203, type: 'o3', mid: 2, lng: 100, lat: 100 }, // no match within threshold
    ];
    const { matches, unmatched } = matchMarkers({
      transform,
      hoyoPoints,
      appsampleMarkers: apps,
      maxDistance: 1, // in lng/lat units (test scale)
    });
    expect(matches[100]).toEqual([200, 'o3']);
    expect(matches[101]).toEqual([201, 'o3']);
    expect(matches[102]).toEqual([202, 'o5']);
    expect(unmatched).toContainEqual({
      appsample_id: 203,
      type: 'o3',
      reason: 'no_candidate_in_range',
    });
  });

  it('skips appsample markers whose type has no hoyo equivalent', () => {
    const apps = [{ id: 300, type: 'o9999', mid: 2, lng: 0, lat: 0 }];
    const { matches, unmatched } = matchMarkers({
      transform,
      hoyoPoints,
      appsampleMarkers: apps,
      maxDistance: 1,
    });
    expect(Object.keys(matches)).toHaveLength(0);
    expect(unmatched[0].reason).toBe('no_hoyo_label');
  });

  it('does not double-assign: a hoyo point keeps its first/closest match', () => {
    const apps = [
      { id: 200, type: 'o3', mid: 2, lng: 0.5, lat: 0 }, // both could match hoyo 100, but 200 is closer
      { id: 201, type: 'o3', mid: 2, lng: 0, lat: 0 },
    ];
    const { matches, unmatched } = matchMarkers({
      transform,
      hoyoPoints,
      appsampleMarkers: apps,
      maxDistance: 1,
    });
    expect(matches[100]).toEqual([201, 'o3']);
    expect(unmatched.find((u) => u.appsample_id === 200)?.reason).toBe('hoyo_already_taken');
  });
});
