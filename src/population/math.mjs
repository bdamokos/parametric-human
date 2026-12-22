// Seeded numbers and the little statistics that sampling needs. No imports.

// Mulberry32: the same seed gives the same numbers on every machine.
export function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = state + 0x6d2b79f5 | 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// One number per row in each of `rows` equal slices of 0 to 1, in random order.
export function slices(rows, random) {
  const order = Array.from({ length: rows }, (_, i) => i);
  for (let i = rows - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order.map(i => (i + random()) / rows);
}

// Share of a normal distribution below z, to 1e-7 (Abramowitz and Stegun 26.2.17).
export function normalShare(z) {
  if (z < 0) return 1 - normalShare(-z);
  const t = 1 / (1 + .2316419 * z);
  const tail = t * (.31938153 + t * (-.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return 1 - Math.exp(-z * z / 2) / 2.506628274631 * tail;
}

// The inverse (Acklam), refined once so that it undoes normalShare.
export function normalPoint(p) {
  if (!(p > 0 && p < 1)) return p <= 0 ? -Infinity : Infinity;
  if (p > .5) return -normalPoint(1 - p);
  let z;
  if (p < .02425) {
    const q = Math.sqrt(-2 * Math.log(p));
    z = (((((-.007784894002430293 * q - .3223964580411365) * q - 2.400758277161838) * q - 2.549732539343734) * q + 4.374664141464968) * q + 2.938163982698783)
      / ((((.007784695709041462 * q + .3224671290700398) * q + 2.445134137142996) * q + 3.754408661907416) * q + 1);
  } else {
    const q = p - .5, r = q * q;
    z = (((((-39.69683028665376 * r + 220.9460984245205) * r - 275.9285104469687) * r + 138.357751867269) * r - 30.66479806614716) * r + 2.506628277459239) * q
      / (((((-54.47609879822406 * r + 161.5858368580409) * r - 155.6989798598866) * r + 66.80131188771972) * r - 13.28068155288572) * r + 1);
  }
  return z - (normalShare(z) - p) * 2.506628274631 * Math.exp(z * z / 2);
}

// Lower triangle L with L * L' = a, for a square matrix as an array of rows.
export function cholesky(a) {
  const n = a.length, l = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let sum = a[i][j];
    for (let k = 0; k < j; k++) sum -= l[i][k] * l[j][k];
    l[i][j] = i === j ? Math.sqrt(Math.max(sum, 1e-14)) : sum / l[j][j];
  }
  return l;
}

// Mean and covariance of a normal vector once the coordinates in `known`
// ([index, value]) are fixed.
export function condition(mean, covariance, known) {
  const m = Float64Array.from(mean), c = covariance.map(row => Float64Array.from(row));
  for (const [k, value] of known) {
    const variance = c[k][k];
    if (variance < 1e-12) continue;
    const gain = c.map(row => row[k] / variance), off = value - m[k], row = Float64Array.from(c[k]);
    for (let i = 0; i < m.length; i++) {
      m[i] += gain[i] * off;
      for (let j = 0; j < m.length; j++) c[i][j] -= gain[i] * row[j];
    }
    m[k] = value;
  }
  return { mean: m, covariance: c };
}
