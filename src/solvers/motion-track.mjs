import { clamp } from './footstep-plan.mjs';

export const mix = (a, b, t) => a + (b - a) * t;

// A calm curve through [[seconds, value], ...], numbers or lists. It never goes
// beyond its keys, rests where two of them are equal and keeps its speed
// elsewhere (Fritsch and Carlson's monotone cubic).
export function track(keys) {
  const list = Array.isArray(keys[0][1]), n = keys.length, at = keys.map(([t]) => t), rows = keys.map(([, v]) => list ? v : [v]);
  if (n === 1) return () => keys[0][1];
  const slopes = rows[0].map((_, c) => {
    const d = [], m = [];
    for (let i = 0; i < n - 1; i++) d.push((rows[i + 1][c] - rows[i][c]) / (at[i + 1] - at[i]));
    for (let i = 0; i < n; i++) {
      if (!i || i === n - 1 || d[i - 1] * d[i] <= 0) { m.push(0); continue; }
      const h = at[i] - at[i - 1], k = at[i + 1] - at[i], a = 2 * k + h, b = k + 2 * h;
      m.push((a + b) / (a / d[i - 1] + b / d[i]));
    }
    return m;
  });
  return t => {
    let i = 0;
    while (i < n - 2 && at[i + 1] < t) i++;
    const h = at[i + 1] - at[i], u = clamp((t - at[i]) / h), w = u * u * (3 - 2 * u);
    const out = rows[i].map((a, c) => mix(a, rows[i + 1][c], w) + h * u * (1 - u) * ((1 - u) * slopes[c][i] - u * slopes[c][i + 1]));
    return list ? out : out[0];
  };
}
