import { MathUtils, Vector3 } from 'three';

/** A curve through some points, at even steps of its parameter. */
export function through(points) {
  const last = points.length - 1, at = k => points[MathUtils.clamp(k, 0, last)];
  return t => {
    const u = MathUtils.clamp(t, 0, 1) * last, i = Math.min(last - 1, Math.floor(u)), f = u - i;
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], f2 = f * f, f3 = f2 * f;
    const mix = e => .5 * (2 * b[e] + (c[e] - a[e]) * f + (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * f2 + (3 * b[e] - a[e] - 3 * c[e] + d[e]) * f3);
    return new Vector3(mix('x'), mix('y'), mix('z'));
  };
}
