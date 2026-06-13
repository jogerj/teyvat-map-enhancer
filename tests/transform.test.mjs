import { describe, it, expect } from 'vitest';
import { fitAffine, applyAffine, residuals } from '../scripts/lib/transform.mjs';

describe('fitAffine', () => {
  it('recovers a known affine transform from 3+ exact pairs', () => {
    // True transform: lng = 0.0001*x + 0*y + 0.5; lat = 0*x - 0.00012*y + 0.1
    const TRUE = { a: 0.0001, b: 0, tx: 0.5, c: 0, d: -0.00012, ty: 0.1 };
    const xy = [
      [0, 0],
      [10000, 0],
      [0, 5000],
      [1000, 1000],
      [-2000, 3000],
    ];
    const pairs = xy.map(([x, y]) => ({
      x,
      y,
      lng: TRUE.a * x + TRUE.b * y + TRUE.tx,
      lat: TRUE.c * x + TRUE.d * y + TRUE.ty,
    }));
    const t = fitAffine(pairs);
    expect(t.a).toBeCloseTo(TRUE.a, 9);
    expect(t.b).toBeCloseTo(TRUE.b, 9);
    expect(t.c).toBeCloseTo(TRUE.c, 9);
    expect(t.d).toBeCloseTo(TRUE.d, 9);
    expect(t.tx).toBeCloseTo(TRUE.tx, 9);
    expect(t.ty).toBeCloseTo(TRUE.ty, 9);
  });

  it('throws when fewer than 3 pairs', () => {
    expect(() =>
      fitAffine([
        { x: 0, y: 0, lng: 0, lat: 0 },
        { x: 1, y: 0, lng: 0, lat: 0 },
      ])
    ).toThrow(/at least 3/);
  });

  it('handles overdetermined systems via least-squares', () => {
    const TRUE = { a: 0.0001, b: 0, tx: 0.5, c: 0, d: -0.00012, ty: 0.1 };
    const pairs = [];
    for (let i = 0; i < 10; i++) {
      const x = i * 100,
        y = i * i * 10;
      const noise = (n) => Math.sin(n) * 1e-6; // tiny noise
      pairs.push({
        x,
        y,
        lng: TRUE.a * x + TRUE.b * y + TRUE.tx + noise(i),
        lat: TRUE.c * x + TRUE.d * y + TRUE.ty + noise(i + 1),
      });
    }
    const t = fitAffine(pairs);
    expect(t.a).toBeCloseTo(TRUE.a, 6);
    expect(t.tx).toBeCloseTo(TRUE.tx, 4);
  });
});

describe('applyAffine', () => {
  it('transforms a point', () => {
    const t = { a: 2, b: 0, tx: 1, c: 0, d: 3, ty: -1 };
    expect(applyAffine(t, 5, 5)).toEqual({ lng: 11, lat: 14 });
  });
});

describe('residuals', () => {
  it('returns per-pair distance and median', () => {
    const t = { a: 1, b: 0, tx: 0, c: 0, d: 1, ty: 0 };
    const pairs = [
      { x: 0, y: 0, lng: 0, lat: 0 },
      { x: 1, y: 0, lng: 1.1, lat: 0 },
      { x: 0, y: 1, lng: 0, lat: 0.9 },
    ];
    const r = residuals(t, pairs);
    expect(r.median).toBeCloseTo(0.1, 9);
    expect(r.max).toBeCloseTo(0.1, 9);
  });
});
