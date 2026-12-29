// What a fluid can land on and run over: a mesh of triangles or a flat floor.
// Both answer the same two questions, where a straight way first meets the
// surface from outside and which of its points lies nearest. Metres.
const { abs, floor, hypot, max, min, sign } = Math;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = v => {
  const long = hypot(...v) || 1;
  return v.map(x => x / long);
};
const key = (i, j, k) => (i * 73856093 ^ j * 19349663 ^ k * 83492791) >>> 0;

/**
 * A mesh in the pose of this moment. `near: { at, reach }` keeps only the
 * triangles close to a place, which makes a large body cheap. `name` comes back
 * with every contact. A contact holds `face`, the first of three corners in
 * `index`, and their `weights`, so that whatever lies there can follow the skin.
 * `rough` is the depth of the fine folds and pores that a passing drop fills: skin holds about 0.04 mm.
 */
export function meshSurface({ positions, index, name = 'mesh', near, cell = .008, rough = 4e-5 }) {
  if (!positions?.length || !index?.length) throw new TypeError('Expected positions and an index of triangles');
  const grid = new Map(), normals = new Float32Array(positions.length), kept = [], welded = new Map(), same = new Uint32Array(positions.length / 3);
  // Corners in one place share a normal, also across a seam of the map.
  for (let i = 0; i < same.length; i++) {
    const at = [0, 1, 2].map(k => Math.round(1e5 * positions[3 * i + k])).join();
    if (!welded.has(at)) welded.set(at, i);
    same[i] = welded.get(at);
  }
  const corner = i => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
  for (let f = 0; f < index.length; f += 3) {
    const [a, b, c] = [0, 1, 2].map(k => corner(index[f + k])), low = [0, 1, 2].map(k => min(a[k], b[k], c[k])), high = [0, 1, 2].map(k => max(a[k], b[k], c[k]));
    if (near && low.some((x, k) => x > near.at[k] + near.reach || high[k] < near.at[k] - near.reach)) continue;
    const n = cross(b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k]));
    if (!(hypot(...n) > 1e-14)) continue;
    kept.push(f);
    for (let k = 0; k < 3; k++) for (let m = 0; m < 3; m++) normals[3 * same[index[f + k]] + m] += n[m];
    const [p, q] = [low, high].map(v => v.map(x => floor(x / cell)));
    for (let i = p[0]; i <= q[0]; i++) for (let j = p[1]; j <= q[1]; j++) for (let k = p[2]; k <= q[2]; k++) {
      const at = key(i, j, k);
      if (!grid.has(at)) grid.set(at, []);
      grid.get(at).push(f);
    }
  }
  const found = (point, f, weights, flat) => {
    const n = [0, 0, 0];
    for (let k = 0; k < 3; k++) for (let m = 0; m < 3; m++) n[m] += weights[k] * normals[3 * same[index[f + k]] + m] / (hypot(...[0, 1, 2].map(q => normals[3 * same[index[f + k]] + q])) || 1);
    return { point, normal: unit(n), flat, face: f, weights, surface };
  };
  const surface = {
    name, rough, positions, index, faces: kept,
    normalAt: i => unit([0, 1, 2].map(k => normals[3 * same[i] + k])),
    /** The first contact on the way from `a` to `b`, seen from outside, or null. `t` runs from 0 to 1. */
    cast(a, b) {
      const way = [0, 1, 2].map(k => b[k] - a[k]), at = a.map(x => floor(x / cell)), step = way.map(sign);
      const next = way.map((d, k) => d ? ((at[k] + (d > 0 ? 1 : 0)) * cell - a[k]) / d : Infinity), each = way.map(d => d ? cell / abs(d) : Infinity);
      let best = null, near = 1;
      for (let from = 0; from <= near;) {
        for (const f of grid.get(key(...at)) ?? []) {
          const p = corner(index[f]), u = corner(index[f + 1]).map((x, k) => x - p[k]), v = corner(index[f + 2]).map((x, k) => x - p[k]), n = cross(u, v), slope = dot(n, way);
          if (slope >= 0) continue;
          const s = [0, 1, 2].map(k => a[k] - p[k]), t = -dot(n, s) / slope;
          if (!(t >= -1e-9 && t <= near)) continue;
          const q = cross(way, s), y = dot(v, q) / slope, z = -dot(u, q) / slope;
          if (y < -1e-7 || z < -1e-7 || y + z > 1 + 1e-7) continue;
          near = t;
          best = found([0, 1, 2].map(k => a[k] + t * way[k]), f, [1 - y - z, y, z], unit(n));
          best.t = t;
        }
        const k = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : next[1] < next[2] ? 1 : 2;
        from = next[k];
        at[k] += step[k];
        next[k] += each[k];
      }
      return best;
    },
    /** The nearest point of the surface within `reach`, or null. */
    closest(p, reach = cell) {
      const [low, high] = [-1, 1].map(way => p.map(x => floor((x + way * reach) / cell))), seen = new Set();
      let best = reach * reach, hit = null;
      for (let i = low[0]; i <= high[0]; i++) for (let j = low[1]; j <= high[1]; j++) for (let k = low[2]; k <= high[2]; k++) for (const f of grid.get(key(i, j, k)) ?? []) {
        if (seen.has(f)) continue;
        seen.add(f);
        const w = nearest(p, corner(index[f]), corner(index[f + 1]), corner(index[f + 2])), d = (w.point[0] - p[0]) ** 2 + (w.point[1] - p[1]) ** 2 + (w.point[2] - p[2]) ** 2;
        if (d < best) [best, hit] = [d, { ...w, f }];
      }
      return hit && found(hit.point, hit.f, hit.weights);
    },
  };
  return surface;
}

// The nearest point of a triangle (Ericson 2005, Real-Time Collision Detection, 5.1.5).
function nearest(p, a, b, c) {
  const sub = (x, y) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]], ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), at = (v, w) => ({ point: [0, 1, 2].map(k => a[k] + v * ab[k] + w * ac[k]), weights: [1 - v - w, v, w] });
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return at(0, 0);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3), 0);
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 >= d3 && d5 >= d6) {
    const w = (d4 - d3) / (d4 - d3 + d5 - d6);
    return at(1 - w, w);
  }
  const all = 1 / (va + vb + vc);
  return at(vb * all, vc * all);
}

/** A flat surface without an edge, such as a floor or a table top. Fluid pools on a level one. `rough` is as above, for a smooth coat of paint. */
export function planeSurface({ at = [0, 0, 0], normal = [0, 1, 0], name = 'floor', rough = 1.2e-5 } = {}) {
  const n = unit(normal), side = p => dot(n, [p[0] - at[0], p[1] - at[1], p[2] - at[2]]);
  const surface = {
    name, rough, plane: true,
    cast(a, b) {
      const from = side(a), to = side(b);
      if (from < 0 || to >= 0 || from === to) return null;
      const t = from / (from - to);
      return { point: [0, 1, 2].map(k => a[k] + t * (b[k] - a[k])), normal: n, flat: n, t, surface };
    },
    closest(p, reach = .01) {
      const d = side(p);
      return abs(d) > reach ? null : { point: p.map((x, k) => x - d * n[k]), normal: n, surface };
    },
  };
  return surface;
}
