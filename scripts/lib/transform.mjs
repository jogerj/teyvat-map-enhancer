/**
 * Fit a 2-D affine transform (lng = ax + by + tx, lat = cx + dy + ty) via least-squares.
 * @param {Array<{x:number,y:number,lng:number,lat:number}>} pairs
 * @returns {{a:number,b:number,c:number,d:number,tx:number,ty:number}}
 */
export function fitAffine(pairs) {
  if (pairs.length < 3) {
    throw new Error('fitAffine: need at least 3 pairs');
  }
  // Solve [x y 1] · [a b tx]^T = lng    (and similarly for lat → c d ty)
  // via normal equations (A^T A)·p = A^T b
  const s_1 = pairs.length;
  let s_xx = 0,
    s_xy = 0,
    s_x = 0,
    s_yy = 0,
    s_y = 0;
  let s_xlng = 0,
    s_ylng = 0,
    s_lng = 0;
  let s_xlat = 0,
    s_ylat = 0,
    s_lat = 0;
  for (const { x, y, lng, lat } of pairs) {
    s_xx += x * x;
    s_xy += x * y;
    s_x += x;
    s_yy += y * y;
    s_y += y;
    s_xlng += x * lng;
    s_ylng += y * lng;
    s_lng += lng;
    s_xlat += x * lat;
    s_ylat += y * lat;
    s_lat += lat;
  }
  const ATA = [
    [s_xx, s_xy, s_x],
    [s_xy, s_yy, s_y],
    [s_x, s_y, s_1],
  ];
  const lngParams = solve3(ATA, [s_xlng, s_ylng, s_lng]);
  const latParams = solve3(ATA, [s_xlat, s_ylat, s_lat]);
  return {
    a: lngParams[0],
    b: lngParams[1],
    tx: lngParams[2],
    c: latParams[0],
    d: latParams[1],
    ty: latParams[2],
  };
}

/**
 * Solve a 3×3 linear system M·p = rhs using the closed-form adjugate / Cramer
 * approach. Returns [p0, p1, p2]; throws if M is singular.
 *
 * For a fixed 3×3 this is roughly the same arithmetic cost as Gaussian
 * elimination but reads more directly: compute the 9 cofactors, expand
 * det(M) along the first row, then x = adj(M)·rhs / det. No partial
 * pivoting — our normal-equations matrix (AᵀA) is symmetric and
 * well-conditioned, so we don't need it.
 */
function solve3(M, rhs) {
  const m00 = M[0][0],
    m01 = M[0][1],
    m02 = M[0][2];
  const m10 = M[1][0],
    m11 = M[1][1],
    m12 = M[1][2];
  const m20 = M[2][0],
    m21 = M[2][1],
    m22 = M[2][2];

  // Cofactor C_ij = (-1)^(i+j) · det(M with row i & col j removed)
  const c00 = m11 * m22 - m12 * m21;
  const c01 = -(m10 * m22 - m12 * m20);
  const c02 = m10 * m21 - m11 * m20;
  const c10 = -(m01 * m22 - m02 * m21);
  const c11 = m00 * m22 - m02 * m20;
  const c12 = -(m00 * m21 - m01 * m20);
  const c20 = m01 * m12 - m02 * m11;
  const c21 = -(m00 * m12 - m02 * m10);
  const c22 = m00 * m11 - m01 * m10;

  // det(M) = first row · its cofactor row
  const det = m00 * c00 + m01 * c01 + m02 * c02;
  if (Math.abs(det) < 1e-12) {
    throw new Error('solve3: singular 3×3 system (degenerate input?)');
  }

  // adj(M) is the *transpose* of the cofactor matrix, so column-j of adj is
  // row-j of cofactors. p = adj(M) · rhs / det.
  return [
    (c00 * rhs[0] + c10 * rhs[1] + c20 * rhs[2]) / det,
    (c01 * rhs[0] + c11 * rhs[1] + c21 * rhs[2]) / det,
    (c02 * rhs[0] + c12 * rhs[1] + c22 * rhs[2]) / det,
  ];
}

export function applyAffine(t, x, y) {
  return { lng: t.a * x + t.b * y + t.tx, lat: t.c * x + t.d * y + t.ty };
}

export function invertAffine(t) {
  const det = t.a * t.d - t.b * t.c;
  if (Math.abs(det) < 1e-18) {
    throw new Error('invertAffine: transform is singular');
  }
  return {
    a: t.d / det,
    b: -t.b / det,
    c: -t.c / det,
    d: t.a / det,
    tx: (t.b * t.ty - t.d * t.tx) / det,
    ty: (t.c * t.tx - t.a * t.ty) / det,
  };
}

export function residuals(t, pairs) {
  const dists = pairs.map(({ x, y, lng, lat }) => {
    const p = applyAffine(t, x, y);
    return Math.hypot(p.lng - lng, p.lat - lat);
  });
  dists.sort((a, b) => a - b);
  const median =
    dists.length % 2
      ? dists[(dists.length - 1) >> 1]
      : (dists[dists.length / 2 - 1] + dists[dists.length / 2]) / 2;
  return {
    dists,
    median,
    max: dists[dists.length - 1],
    mean: dists.reduce((s, v) => s + v, 0) / dists.length,
  };
}
