import { MathUtils } from 'three';
import { generator } from './random.mjs';

const { abs, atan2, ceil, floor, hypot, max, min, PI } = Math, { clamp, euclideanModulo: mod, lerp } = MathUtils;

/** Twice the area of a flat triangle, below zero when it is seen from behind. */
export const areaOf = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);

/** The height of a triangle over a place, or NaN beside it. Its corners are [across, along, height]. */
export function heightAt(a, b, c, x, y, area = areaOf(a, b, c)) {
  const s = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area, t = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / area;
  return s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6 ? NaN : a[2] + s * (b[2] - a[2]) + t * (c[2] - a[2]);
}

/** Visit the places of a grid that a triangle covers, with its height there. Without `columns` the grid goes round. */
export function raster(a, b, c, rows, columns, visit) {
  const area = areaOf(a, b, c);
  if (abs(area) < 1e-9) return;
  for (let j = max(0, ceil(min(a[1], b[1], c[1]))); j <= min(rows - 1, max(a[1], b[1], c[1])); j++) {
    for (let i = max(columns ? 0 : -Infinity, ceil(min(a[0], b[0], c[0]))); i <= min(columns ? columns - 1 : Infinity, max(a[0], b[0], c[0])); i++) {
      const height = heightAt(a, b, c, i, j, area);
      if (height === height) visit(i, j, height);
    }
  }
}

/** The value between a place `i`, `j` of a grid and the next ones: `s` of the way across and `t` along. */
export const amid = (at, i, j, s, t) => lerp(lerp(at(i, j), at(i + 1, j), s), lerp(at(i, j + 1), at(i + 1, j + 1), s), t);

/** Smooth noise that repeats every unit, on a lattice of `columns` by `rows` cells. */
export function lattice(columns, rows, seed) {
  const values = Float64Array.from({ length: columns * rows }, generator(seed)), fade = t => t * t * (3 - 2 * t);
  const at = (i, j) => values[mod(j, rows) * columns + mod(i, columns)];
  return (u, v) => {
    const x = u * columns, y = v * rows, i = floor(x), j = floor(y);
    return amid(at, i, j, fade(x - i), fade(y - j));
  };
}

/**
 * Marks in `map` how far cloth or skin reaches from an upright axis at `z`: `turns` places
 * round it and a row every `step` from `low` up. Triangles with a corner to `skip` leave no mark.
 */
export function wind(map, { turns, step, low, z }, points, index, skip = () => false) {
  const at = i => [atan2(points[3 * i], points[3 * i + 2] - z) * turns / (2 * PI), (points[3 * i + 1] - low) / step, hypot(points[3 * i], points[3 * i + 2] - z)];
  for (let k = 0; k < index.length; k += 3) {
    const ids = [index[k], index[k + 1], index[k + 2]];
    if (ids.some(i => skip(i))) continue;
    const [a, b, c] = ids.map(at);
    for (const v of [b, c]) v[0] -= turns * Math.round((v[0] - a[0]) / turns);
    raster(a, b, c, map.length / turns, 0, (i, j, r) => {
      const cell = j * turns + mod(i, turns);
      map[cell] = max(map[cell], r);
    });
  }
}

/** What such a map says at a place `u` round the axis, not below zero, and at the height `y`. */
export function unwind(map, { turns, step, low }, u, y) {
  const rows = map.length / turns, v = clamp((y - low) / step, 0, rows - 1), i = floor(u), j = min(rows - 2, floor(v));
  return amid((i, j) => map[j * turns + i % turns], i, j, u - i, v - j);
}
