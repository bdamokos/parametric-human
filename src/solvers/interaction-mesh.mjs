// Two or more bodies as one mesh of tetrahedra between their joints. When a
// pose goes over to people of another size, each joint tries to keep its place
// among its neighbours, on its own body and on the other one, while bones keep
// their real lengths and contacts stay where they are asked for. Points are
// [x, y, z] lists in any one unit. The result depends on the input alone.
//
// After E. S. L. Ho, T. Komura and C.-L. Tai, "Spatial relationship preserving
// character motion adaptation", ACM Transactions on Graphics 29(4), 2010. The
// tetrahedra come from the incremental Delaunay method of A. Bowyer and of
// D. F. Watson, The Computer Journal 24(2), 1981.
import { checkObjectOptions } from './object-options.mjs';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const clamp = x => Math.min(1, Math.max(0, x));

function checkPoints(points, least, name) {
  if (!Array.isArray(points) || points.length < least) throw new TypeError(`Expected ${name} as a list of ${least} or more [x, y, z]`);
  for (const p of points) if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) throw new TypeError(`Expected ${name} of three finite numbers each`);
}

// The ball through four points.
function ball(points, ids) {
  const [a, b, c, d] = ids.map(i => points[i]), u = sub(b, a), v = sub(c, a), w = sub(d, a);
  const vw = cross(v, w), wu = cross(w, u), uv = cross(u, v), volume = 2 * dot(u, vw);
  const at = [0, 1, 2].map(k => (dot(u, u) * vw[k] + dot(v, v) * wu[k] + dot(w, w) * uv[k]) / volume);
  return { ids, centre: at.map((x, k) => x + a[k]), square: dot(at, at) };
}

// Points of a regular pose lie in planes and on common spheres, where the
// tetrahedra are not unique. A tiny shift that depends only on the number of the
// point decides.
function tetrahedra(points) {
  const n = points.length, low = [0, 1, 2].map(k => Math.min(...points.map(p => p[k]))), high = [0, 1, 2].map(k => Math.max(...points.map(p => p[k])));
  const size = Math.max(...high.map((h, k) => h - low[k])), middle = low.map((l, k) => (l + high[k]) / 2);
  if (!(size > 0)) throw new RangeError('The points of a mesh have to lie apart');
  const noise = (i, k) => { const s = Math.sin(12.9898 * (i + 1) + 78.233 * (k + 1)) * 43758.5453; return s - Math.floor(s) - .5; };
  const at = points.map((p, i) => p.map((x, k) => (x - middle[k]) / size + 2e-4 * noise(i, k))), far = 60;
  at.push([far, far, far], [far, -far, -far], [-far, far, -far], [-far, -far, far]);
  let cells = [ball(at, [n, n + 1, n + 2, n + 3])];
  for (let i = 0; i < n; i++) {
    const faces = new Map(), kept = [];
    for (const cell of cells) {
      const d = sub(at[i], cell.centre);
      if (dot(d, d) >= cell.square) { kept.push(cell); continue; }
      for (let k = 0; k < 4; k++) {
        const face = cell.ids.filter((_, j) => j !== k), key = face.slice().sort((a, b) => a - b).join();
        if (faces.has(key)) faces.delete(key); else faces.set(key, face);
      }
    }
    cells = kept;
    for (const face of faces.values()) cells.push(ball(at, [...face, i]));
  }
  return cells.map(cell => cell.ids).filter(ids => ids.every(i => i < n));
}

/** The mesh over the joints of all bodies in the pose to copy: { points, tetrahedra, edges, around }. */
export function buildInteractionMesh(points) {
  checkPoints(points, 5, 'points');
  const cells = tetrahedra(points), near = points.map(() => new Set());
  for (const ids of cells) for (const i of ids) for (const j of ids) if (i !== j) near[i].add(j);
  // Near neighbours count more, by one over their distance.
  const around = near.map((set, i) => {
    const list = [...set].sort((a, b) => a - b), pull = list.map(j => 1 / Math.max(1e-9, distance(points[i], points[j]))), sum = pull.reduce((a, b) => a + b, 0);
    return list.map((to, k) => ({ to, weight: pull[k] / sum }));
  });
  return { points: points.map(p => p.slice()), tetrahedra: cells, edges: near.flatMap((set, i) => [...set].filter(j => j > i).sort((a, b) => a - b).map(j => [i, j])), around };
}

// Where a point lies from the weighted middle of its neighbours.
const laplacian = (around, points) => points.map((p, i) => p.map((x, k) => around[i].reduce((sum, { to, weight }) => sum - weight * points[to][k], x)));

// Nearest points of two segments as shares along each (Ericson, Real-Time
// Collision Detection, 5.1.9).
function nearest(a, b, c, d) {
  const u = sub(b, a), v = sub(d, c), r = sub(a, c), uu = dot(u, u), vv = dot(v, v), uv = dot(u, v), ur = dot(u, r), vr = dot(v, r), den = uu * vv - uv * uv;
  let s = den > 1e-14 ? clamp((uv * vr - vv * ur) / den) : 0, t = vv ? (uv * s + vr) / vv : 0;
  if (t < 0 || t > 1) { t = clamp(t); s = uu ? clamp((uv * t - ur) / uu) : 0; }
  return [s, t];
}

// The places where two segments keep each other away: the nearest one, and each
// end against the other segment. With the nearest one alone, two upright trunks
// would tip to and fro between their ends.
function meets(a, b, c, d) {
  const along = (p, from, to) => { const u = sub(to, from), uu = dot(u, u); return uu ? clamp(dot(sub(p, from), u) / uu) : 0; };
  return [nearest(a, b, c, d), [0, along(a, c, d)], [1, along(b, c, d)], [along(c, a, b), 0], [along(d, a, b), 1]];
}
const apartAt = (at, [i, j], [p, q], s, t) => [0, 1, 2].map(k => at[i][k] + s * (at[j][k] - at[i][k]) - at[p][k] - t * (at[q][k] - at[p][k]));

// Least squares through the normal equations. Each row is a list of
// [unknown, factor] with a value and a weight.
function normal(n) {
  const M = new Float64Array(n * n), y = new Float64Array(n);
  return {
    add(row, value, weight) {
      for (const [i, a] of row) {
        y[i] += weight * a * value;
        for (const [j, b] of row) if (j <= i) M[i * n + j] += weight * a * b;
      }
    },
    copy(other) { M.set(other.M); y.set(other.y); },
    M, y,
    solve() { // Cholesky
      for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
        let sum = M[i * n + j];
        for (let k = 0; k < j; k++) sum -= M[i * n + k] * M[j * n + k];
        M[i * n + j] = i === j ? Math.sqrt(Math.max(1e-14, sum)) : sum / M[j * n + j];
      }
      for (let i = 0; i < n; i++) { let sum = y[i]; for (let k = 0; k < i; k++) sum -= M[i * n + k] * y[k]; y[i] = sum / M[i * n + i]; }
      for (let i = n - 1; i >= 0; i--) { let sum = y[i]; for (let k = i + 1; k < n; k++) sum -= M[k * n + i] * y[k]; y[i] = sum / M[i * n + i]; }
      return y;
    },
  };
}

/**
 * New places for the points of a mesh.
 * lengths: [{ a, b, length }], bones between two points
 * pins: [{ point, target, weight }], weight 1 counts as much as the shape, 1000 holds
 * apart: [{ a: [i, j], b: [k, l], distance }], segments that stay this far from each other. A point is [i, i].
 */
export function deformInteractionMesh(mesh, options = {}) {
  checkObjectOptions(options, ['lengths', 'pins', 'apart', 'iterations']);
  const { lengths = [], pins = [], apart = [], iterations = 30 } = options, { points, around } = mesh ?? {}, count = points?.length;
  if (!around) throw new TypeError('Expected a mesh of buildInteractionMesh');
  const known = i => { if (!(Number.isInteger(i) && i >= 0 && i < count)) throw new RangeError(`Expected a point from 0 to ${count - 1}, not ${i}`); };
  if (!(Number.isInteger(iterations) && iterations > 0)) throw new RangeError('Expected iterations as a whole number above 0');
  for (const { a, b, length } of lengths) { known(a); known(b); if (!(length > 0 && Number.isFinite(length))) throw new RangeError('Expected a bone length above 0'); }
  for (const { point, target, weight = 1 } of pins) { known(point); checkPoints([target], 1, 'a target'); if (!(weight >= 0 && Number.isFinite(weight))) throw new RangeError('Expected a weight of 0 or more'); }
  for (const { a, b, distance } of apart) { [...a, ...b].forEach(known); if (!(distance >= 0 && Number.isFinite(distance))) throw new RangeError('Expected a distance of 0 or more'); }

  // What stays the same in every round: the shape and the pins.
  const wanted = laplacian(around, points), fixed = normal(3 * count);
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) fixed.add([[3 * i + k, 1], ...around[i].map(({ to, weight }) => [3 * to + k, -weight])], wanted[i][k], 1);
  for (const { point, target, weight = 1 } of pins) for (let k = 0; k < 3; k++) fixed.add([[3 * point + k, 1]], target[k], weight);
  let at = points.map(p => p.slice());
  const before = lengths.map(({ a, b }) => distance(points[a], points[b]));
  const round = normal(3 * count), firm = 1e4;
  for (let n = 0; n < iterations; n++) {
    round.copy(fixed);
    // Bones grow into their new lengths in the first half of the rounds. A point
    // moves with some reluctance, or a nearly straight limb would overshoot.
    const grown = Math.min(1, 2 * (n + 1) / iterations), calm = 2;
    for (let i = 0; i < 3 * count; i++) round.add([[i, 1]], at[(i / 3) | 0][i % 3], calm);
    for (const [m, { a, b, length }] of lengths.entries()) {
      const d = sub(at[a], at[b]), l = Math.hypot(...d) || 1e-9;
      round.add([0, 1, 2].flatMap(k => [[3 * a + k, d[k] / l], [3 * b + k, -d[k] / l]]), before[m] + grown * (length - before[m]), firm);
    }
    for (const { a: [i, j], b: [p, q], distance: least } of apart) {
      for (const [s, t] of meets(at[i], at[j], at[p], at[q])) {
        const d = apartAt(at, [i, j], [p, q], s, t), l = Math.hypot(...d);
        if (l >= least) continue;
        const out = l > 1e-9 ? d.map(x => x / l) : [0, 0, 1];
        round.add([0, 1, 2].flatMap(k => [[3 * i + k, (1 - s) * out[k]], [3 * j + k, s * out[k]], [3 * p + k, (t - 1) * out[k]], [3 * q + k, -t * out[k]]]), least, firm);
      }
    }
    const x = round.solve();
    at = at.map((_, i) => [x[3 * i], x[3 * i + 1], x[3 * i + 2]]);
  }
  const now = laplacian(around, at);
  return { points: at,
    // The largest miss of a bone, of a distance to keep and of a place among neighbours.
    error: { length: Math.max(0, ...lengths.map(({ a, b, length }) => Math.abs(distance(at[a], at[b]) - length))),
      apart: Math.max(0, ...apart.map(({ a, b, distance: least }) => least - Math.hypot(...apartAt(at, a, b, ...nearest(...[...a, ...b].map(i => at[i])))))),
      shape: Math.max(...now.map((p, i) => distance(p, wanted[i]))) } };
}
