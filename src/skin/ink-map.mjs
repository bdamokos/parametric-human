// Where ink lies on a body: places in a drawing for the vertices of the skin,
// and pictures of the parts of the UV map that carry ink.
import { placeKey } from '../geometry.mjs';
import { exit } from './layers.mjs';
import { frameAt } from './places.mjs';
import { raster } from './raster.mjs';

const { abs, atan2, ceil, cos, floor, hypot, max, min, PI, sin, sqrt } = Math;

const LIMB = { shoulder: 'arm', upper_arm: 'arm', elbow: 'fore', elbow_fold: 'fore', forearm: 'fore', inner_forearm: 'fore', wrist: 'fore', inner_wrist: 'fore', thigh: 'thigh', knee: 'thigh', knee_fold: 'thigh', shin: 'calf', calf: 'calf', ankle: 'calf' };
const BONES = { arm: ['upperarm', 'lowerarm', 'upperarm|lowerarm'], fore: ['lowerarm', 'hand', 'upperarm|lowerarm|hand'], thigh: ['thigh', 'calf', 'thigh|calf'], calf: ['calf', 'foot', 'thigh|calf|foot'] };
export const limbOf = at => LIMB[at] ?? null;

// ------------------------------------------------------- Exponential map

// `v` turned as the shortest way from the unit normal `a` to `b` turns.
function turned(v, a, b, out) {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0], c = 1 + a[0] * b[0] + a[1] * b[1] + a[2] * b[2], k = c > 1e-6 ? (x * v[0] + y * v[1] + z * v[2]) / c : 0, d = c - 1;
  out[0] = d * v[0] + y * v[2] - z * v[1] + k * x;
  out[1] = d * v[1] + z * v[0] - x * v[2] + k * y;
  out[2] = d * v[2] + x * v[1] - y * v[0] + k * z;
  return out;
}
const unit = v => {
  const l = hypot(v[0], v[1], v[2]) || 1;
  v[0] /= l;
  v[1] /= l;
  v[2] /= l;
  return v;
};

/**
 * Lay a flat drawing on the skin around a frame. Returns `at`, millimetres to
 * the right and up for each vertex, NaN where the drawing doesn't reach.
 *
 * The discrete exponential map of Schmidt, Grimm and Wyvill 2006 ("Interactive
 * decal compositing with discrete exponential maps"): from the middle outwards
 * each vertex takes its place from its neighbours that have one, whose tangent
 * frames turn along with the skin. It keeps the way from the middle. A few
 * rounds of Sorkine and Alexa 2007 ("As-rigid-as-possible surface modeling")
 * then share what is left of the strain between all triangles.
 */
export function expMap({ points, normals, index }, frame, reach) {
  const { point, n: out, x, y } = frame, at = new Float32Array(2 * points.length / 3).fill(NaN), far = .001 * reach;
  // The skin near the drawing, with one vertex where the UV map has a seam.
  const ids = new Map(), first = [], same = new Map(), faces = [], near = i => (points[3 * i] - point.x) ** 2 + (points[3 * i + 1] - point.y) ** 2 + (points[3 * i + 2] - point.z) ** 2;
  const add = i => {
    if (same.has(i)) return same.get(i);
    const key = placeKey(points, i);
    if (!ids.has(key)) ids.set(key, first.push(i) - 1);
    same.set(i, ids.get(key));
    return ids.get(key);
  };
  const wide = far * far;
  for (let f = 0; f < index.count; f += 3) {
    const a = index.getX(f), b = index.getX(f + 1), c = index.getX(f + 2);
    if (near(a) > wide && near(b) > wide && near(c) > wide) continue;
    const t = [add(a), add(b), add(c)];
    if (t[0] !== t[1] && t[1] !== t[2] && t[2] !== t[0]) faces.push(t);
  }
  const count = first.length, p = first.map(i => [points[3 * i], points[3 * i + 1], points[3 * i + 2]]), beside = p.map(() => new Set());
  for (const [a, b, c] of faces) for (const [i, j] of [[a, b], [b, c], [c, a]]) {
    beside[i].add(j);
    beside[j].add(i);
  }
  // Small dents don't steer the drawing.
  let n = first.map(i => [normals[3 * i], normals[3 * i + 1], normals[3 * i + 2]]);
  for (let round = 0; round < 2; round++) n = n.map((own, i) => {
    const sum = [2 * own[0], 2 * own[1], 2 * own[2]];
    let all = 2;
    for (const j of beside[i]) if (hypot(p[i][0] - p[j][0], p[i][1] - p[j][1], p[i][2] - p[j][2]) < .008) {
      all++;
      for (let k = 0; k < 3; k++) sum[k] += n[j][k];
    }
    return all > 2 ? unit(sum) : own;
  });
  // The triangle under the middle comes first. A frame can lie a little beside the skin.
  let start = null, best = Infinity;
  for (const t of faces) {
    const [a, b, c] = t.map(i => p[i]), e = [0, 1, 2].map(k => b[k] - a[k]), g = [0, 1, 2].map(k => c[k] - a[k]), q = [point.x - a[0], point.y - a[1], point.z - a[2]];
    const ee = e[0] * e[0] + e[1] * e[1] + e[2] * e[2], eg = e[0] * g[0] + e[1] * g[1] + e[2] * g[2], gg = g[0] * g[0] + g[1] * g[1] + g[2] * g[2], qe = q[0] * e[0] + q[1] * e[1] + q[2] * e[2], qg = q[0] * g[0] + q[1] * g[1] + q[2] * g[2], det = ee * gg - eg * eg || 1e-20;
    let u = max(0, min(1, (gg * qe - eg * qg) / det)), v = max(0, min(1, (ee * qg - eg * qe) / det));
    if (u + v > 1) [u, v] = [u / (u + v), v / (u + v)];
    const d = hypot(...[0, 1, 2].map(k => q[k] - u * e[k] - v * g[k]));
    if (d < best) [best, start] = [d, { t, w: [1 - u - v, u, v] }];
  }
  const place = new Float64Array(2 * count), right = p.map(() => [0, 0, 0]), way = new Float64Array(count).fill(Infinity), done = new Uint8Array(count);
  if (!start) return { at, faces: [] };
  const seed = { p: [0, 1, 2].map(k => start.t.reduce((s, i, j) => s + start.w[j] * p[i][k], 0)), n: unit([0, 1, 2].map(k => start.t.reduce((s, i, j) => s + start.w[j] * n[i][k], 0))) };
  seed.x = turned(x.toArray(), out.toArray(), seed.n, [0, 0, 0]);
  // From a settled place with its frame to the next: along the skin between their normals.
  const mid = [0, 0, 0], ax = [0, 0, 0], ay = [0, 0, 0], d = [0, 0, 0], step = (from, fn, fx, i) => {
    for (let k = 0; k < 3; k++) {
      mid[k] = fn[k] + n[i][k];
      d[k] = p[i][k] - from[k];
    }
    unit(mid);
    turned(fx, fn, mid, ax);
    ay[0] = mid[1] * ax[2] - mid[2] * ax[1];
    ay[1] = mid[2] * ax[0] - mid[0] * ax[2];
    ay[2] = mid[0] * ax[1] - mid[1] * ax[0];
    const long = hypot(d[0], d[1], d[2]), u = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2], v = d[0] * ay[0] + d[1] * ay[1] + d[2] * ay[2], k = long / (hypot(u, v) || 1);
    return [k * u, k * v, long];
  };
  const queue = [];
  for (const i of start.t) {
    const [u, v, long] = step(seed.p, seed.n, seed.x, i);
    place.set([u, v], 2 * i);
    turned(seed.x, seed.n, n[i], right[i]);
    way[i] = long;
    done[i] = 2;
    queue.push(i);
  }
  const turn = [0, 0, 0];
  while (queue.length) {
    let k = 0;
    for (let q = 1; q < queue.length; q++) if (way[queue[q]] < way[queue[k]]) k = q;
    const [i] = queue.splice(k, 1);
    if (done[i] !== 2) {
      let sum = 0, u = 0, v = 0;
      const frame = [0, 0, 0];
      for (const j of beside[i]) if (done[j]) {
        const [a, b, long] = step(p[j], n[j], right[j], i), w = 1 / (long + 1e-7);
        sum += w;
        u += w * (place[2 * j] + a);
        v += w * (place[2 * j + 1] + b);
        turned(right[j], n[j], n[i], turn);
        for (let c = 0; c < 3; c++) frame[c] += w * turn[c];
      }
      place.set([u / sum, v / sum], 2 * i);
      const off = frame[0] * n[i][0] + frame[1] * n[i][1] + frame[2] * n[i][2];
      right[i] = unit(frame.map((c, k) => c - off * n[i][k]));
      done[i] = 1;
    }
    if (way[i] > far) continue;
    for (const j of beside[i]) if (!done[j]) {
      const long = way[i] + hypot(p[i][0] - p[j][0], p[i][1] - p[j][1], p[i][2] - p[j][2]);
      if (way[j] === Infinity) queue.push(j);
      way[j] = min(way[j], long);
    }
  }
  // Triangles that keep their shape: behind a limb the drawing would meet itself.
  const flat = [];
  for (const t of faces) if (t.every(i => done[i])) {
    const [a, b, c] = t, e = hypot(p[b][0] - p[a][0], p[b][1] - p[a][1], p[b][2] - p[a][2]), long = [0, 1, 2].map(k => p[c][k] - p[a][k]), u = [0, 1, 2].reduce((s, k) => s + long[k] * (p[b][k] - p[a][k]), 0) / e, v = sqrt(max(0, long[0] ** 2 + long[1] ** 2 + long[2] ** 2 - u * u));
    const good = [[a, b], [b, c], [c, a]].every(([i, j]) => {
      const k = hypot(place[2 * i] - place[2 * j], place[2 * i + 1] - place[2 * j + 1]) / hypot(p[i][0] - p[j][0], p[i][1] - p[j][1], p[i][2] - p[j][2]);
      return k > .6 && k < 1.6;
    });
    if (good && v > 1e-9) flat.push({ t, rest: [[0, 0], [e, 0], [u, v]] });
  }
  relax(place, flat, seed, start);
  const kept = new Uint8Array(count);
  for (const { t } of flat) for (const i of t) kept[i] = 1;
  for (const [i, id] of same) if (kept[id]) {
    at[2 * i] = 1000 * place[2 * id];
    at[2 * i + 1] = 1000 * place[2 * id + 1];
  }
  return { at };
}

// Each triangle turns its true shape to where it lies, and each vertex goes to
// the mean of what its triangles ask for. The middle stays, and so does up.
function relax(place, flat, seed, start) {
  const count = place.length / 2, sum = new Float64Array(2 * count), weight = new Float64Array(count), middle = () => [0, 1].map(k => start.t.reduce((s, i, j) => s + start.w[j] * place[2 * i + k], 0)), before = place.slice();
  for (let round = 0; round < 24; round++) {
    sum.fill(0);
    weight.fill(0);
    for (const { t, rest } of flat) {
      const mx = (place[2 * t[0]] + place[2 * t[1]] + place[2 * t[2]]) / 3, my = (place[2 * t[0] + 1] + place[2 * t[1] + 1] + place[2 * t[2] + 1]) / 3, rx = (rest[1][0] + rest[2][0]) / 3, ry = rest[2][1] / 3;
      let c = 0, s = 0;
      for (let k = 0; k < 3; k++) {
        const a = rest[k][0] - rx, b = rest[k][1] - ry, u = place[2 * t[k]] - mx, v = place[2 * t[k] + 1] - my;
        c += a * u + b * v;
        s += a * v - b * u;
      }
      const l = hypot(c, s) || 1;
      // The middle of the drawing matters most.
      const w = rest[1][0] * rest[2][1] / (1e-3 + mx * mx + my * my);
      for (let k = 0; k < 3; k++) {
        const a = rest[k][0] - rx, b = rest[k][1] - ry, o = 2 * t[k];
        sum[o] += w * (mx + (c * a - s * b) / l);
        sum[o + 1] += w * (my + (s * a + c * b) / l);
        weight[t[k]] += w;
      }
    }
    for (let i = 0; i < count; i++) if (weight[i]) for (let k = 0; k < 2; k++) place[2 * i + k] = sum[2 * i + k] / weight[i];
  }
  // Back to the middle, and turned as it was there.
  const [x, y] = middle();
  let c = 0, s = 0;
  for (const i of start.t) {
    const u = place[2 * i] - x, v = place[2 * i + 1] - y, a = before[2 * i], b = before[2 * i + 1];
    c += u * a + v * b;
    s += u * b - v * a;
  }
  const l = hypot(c, s) || 1;
  for (let i = 0; i < count; i++) {
    const u = place[2 * i] - x, v = place[2 * i + 1] - y;
    place[2 * i] = (c * u - s * v) / l;
    place[2 * i + 1] = (s * u + c * v) / l;
  }
}

// ------------------------------------------------------------------ Bands

// Around a limb: the outline of the skin at a few heights, and the way along it
// from the middle of the drawing.
const AROUND = 72;
function around(surface, frame, at, side, high) {
  const [from, to, skin] = BONES[limbOf(at)], start = surface.joints.get(from + '_' + side), end = surface.joints.get(to + '_' + side);
  if (!start || !end) return null;
  const up = start.clone().sub(end).normalize(), faces = surface.held(new RegExp(`^(${skin})(_.*)?_${side}$`)), out = frame.n.clone().addScaledVector(up, -frame.n.dot(up)).normalize(), right = up.clone().cross(out);
  // Beyond the edge of the ink too, for triangles longer than the band is high.
  const level = frame.point.clone().sub(start).dot(up), rows = 9, reach = .0005 * high + .004, radius = [], way = [], total = [];
  for (let k = 0; k < rows; k++) {
    const middle = start.clone().addScaledVector(up, level + reach * (2 * k / (rows - 1) - 1)), r = [];
    for (let i = 0; i < AROUND; i++) {
      const angle = 2 * PI * i / AROUND, ray = out.clone().multiplyScalar(cos(angle)).addScaledVector(right, sin(angle)), hit = exit(surface, faces, middle, ray);
      r.push(hit ? hit.distanceTo(middle) : null);
    }
    // A ray through a gap in the skin takes its neighbour's length.
    const known = r.find(Boolean) ?? radius.at(-1)?.[0] ?? .04;
    for (let i = 0; i < AROUND; i++) r[i] ??= r[i - 1] ?? known;
    const s = [0];
    for (let i = 0; i < AROUND; i++) {
      const a = r[i], b = r[(i + 1) % AROUND];
      s.push(s[i] + 1000 * sqrt(a * a + b * b - 2 * a * b * cos(2 * PI / AROUND)));
    }
    radius.push(r);
    way.push(s);
    total.push(s[AROUND]);
  }
  /** Share of the way round the limb from -.5 to .5 and millimetres up it, or null off this limb. */
  const map = (p, n, own) => {
    const x = p[0] - start.x, y = p[1] - start.y, z = p[2] - start.z, rise = x * up.x + y * up.y + z * up.z - level, a = x * right.x + y * right.y + z * right.z, b = x * out.x + y * out.y + z * out.z, far = hypot(a, b);
    if (abs(rise) > reach + .1 || far > .16) return null;
    const row = max(0, min(1, (rise / reach + 1) / 2)) * (rows - 1), k = min(rows - 2, floor(row)), t = row - k, turn = (atan2(a, b) / (2 * PI) + 1) % 1 * AROUND, i = min(AROUND - 1, floor(turn)), s = turn - i;
    const read = list => (1 - t) * ((1 - s) * list[k][i] + s * list[k][(i + 1) % list[k].length]) + t * ((1 - s) * list[k + 1][i] + s * list[k + 1][(i + 1) % list[k + 1].length]);
    // Another limb, or the trunk beside the arm, is another place.
    if (!own && (abs(far - read(radius)) > .012 + .35 * max(0, abs(rise) - reach) || (n && n[0] * (a * right.x + b * out.x) + n[1] * (a * right.y + b * out.y) + n[2] * (a * right.z + b * out.z) < 0))) return null;
    const x1 = read(way) / ((1 - t) * total[k] + t * total[k + 1]);
    return [x1 > .5 ? x1 - 1 : x1, 1000 * rise];
  };
  return { map, faces, girth: total[rows >> 1], within: (p => {
    const x = p[0] - start.x, y = p[1] - start.y, z = p[2] - start.z;
    return abs(x * up.x + y * up.y + z * up.z - level) < reach + .1;
  }) };
}

// Shares of the swing of an upper arm that the bones of the arm take. The shoulder blade stays with the chest, near enough.
const SWING = [[/^upperarm_half/, .5], [/^(upperarm|lowerarm|hand)/, 1]], ARMS = [8, 75]; // hanging and raised, degrees from straight down

/**
 * Near the armpit the skin follows the shoulder blade and the chest too, so a
 * line that is level on the bind pose steps when the arm swings. These are the
 * heights in millimetres to lay a band at instead, so that it is as level as
 * can be between a hanging and a raised arm. The bind pose lies half way between
 * those and counts as much as both.
 */
function levelled({ points, joints, bonesOf }, side, at) {
  const start = joints.get('upperarm_' + side), along = joints.get('lowerarm_' + side).clone().sub(start).normalize(), lift = along.clone().multiplyScalar(-along.y);
  lift.y += 1;
  lift.normalize();
  const now = Math.acos(max(-1, min(1, -along.y))), rises = [], ids = [];
  let n = 0, sy = 0, sr = 0, syy = 0, syr = 0;
  for (let i = 0; i < at.length / 2; i++) {
    const y = at[2 * i + 1];
    if (y !== y) continue;
    const r = [points[3 * i] - start.x, points[3 * i + 1] - start.y, points[3 * i + 2] - start.z], a = r[0] * along.x + r[1] * along.y + r[2] * along.z, b = r[0] * lift.x + r[1] * lift.y + r[2] * lift.z;
    let rise = 0;
    for (const [name, weight] of bonesOf(i)) {
      const share = SWING.find(([bones]) => bones.test(name))?.[1] ?? 0;
      if (share < 1) for (const angle of ARMS) {
        const turn = (share - 1) * (angle * PI / 180 - now);
        rise += 500 * weight / ARMS.length * (a - a * cos(turn) + b * sin(turn));
      }
    }
    ids.push(i);
    rises.push(rise);
    // What the whole ring does alike would only stretch the drawing.
    n++;
    sy += y;
    sr += rise;
    syy += y * y;
    syr += y * rise;
  }
  const slope = (n * syr - sy * sr) / (n * syy - sy * sy || 1), mean = (sr - slope * sy) / (n || 1);
  ids.forEach((i, k) => { at[2 * i + 1] += rises[k] - mean - slope * at[2 * i + 1]; });
}

/**
 * Where a tattoo lies: `at` has millimetres in the drawing for each vertex, or
 * NaN. Round a limb, places that are `period` millimetres apart are the same.
 */
export function placeInk(surface, { at: name, side, shift, turn, wrap }, [wide, high]) {
  const frame = frameAt(surface, side ? name + '_' + side[0] : name, { shift, turn: wrap ? 0 : turn });
  if (!frame) return null;
  if (!wrap) return { frame, period: 0, at: expMap(surface, frame, .5 * hypot(wide, high) + 4).at };
  const round = limbOf(name) && around(surface, frame, name, side[0], high);
  if (!round) return null;
  // A band closes with whole repeats of its drawing.
  const period = max(1, Math.round(round.girth / wide)) * wide, { points, normals } = surface, at = new Float32Array(2 * points.length / 3).fill(NaN);
  const own = new Uint8Array(points.length / 3);
  for (const f of round.faces) for (let k = 0; k < 3; k++) own[surface.index.getX(f + k)] = 1;
  for (let i = 0; i < points.length / 3; i++) {
    const p = points.subarray(3 * i, 3 * i + 3), q = round.within(p) && round.map(p, normals.subarray(3 * i, 3 * i + 3), own[i]);
    if (q) at.set([q[0] * period, q[1]], 2 * i);
  }
  if (limbOf(name) === 'arm') levelled(surface, side[0], at);
  return { frame, period, girth: round.girth, at };
}

// ---------------------------------------------------------------- Windows

/** Places in the drawing for the corners of a triangle, or null off the drawing. */
export function corners({ at, period }, t, out) {
  for (let k = 0; k < 3; k++) {
    out[2 * k] = at[2 * t[k]];
    out[2 * k + 1] = at[2 * t[k] + 1];
    if (out[2 * k] !== out[2 * k]) return null;
    if (period && k) out[2 * k] -= period * Math.round((out[2 * k] - out[0]) / period);
  }
  return out;
}

const PARTS = 12;  // most pictures of ink on one figure
const MARGIN = 3; // millimetres of ink past the edge of a picture and of a piece of the map
const both = (a, b) => ({ box: [min(a.box[0], b.box[0]), min(a.box[1], b.box[1]), max(a.box[2], b.box[2]), max(a.box[3], b.box[3])], mm: [max(a.mm[0], b.mm[0]), max(a.mm[1], b.mm[1])] });
const spans = ({ box, mm }) => [(box[2] - box[0]) * mm[0], (box[3] - box[1]) * mm[1]];

/**
 * The parts of the UV map with ink, each as tight as its ink. `list` holds
 * `{ place, grid }`. A picture shows at most `most` millimetres, if the ink of
 * one piece of the map allows it.
 */
export function inkWindows({ uv, index, points }, list, most) {
  const faces = [], parent = new Map(), found = [], q = new Float64Array(6), root = i => {
    while (parent.get(i) !== i) i = parent.get(i);
    return i;
  };
  for (const { place, grid } of list) {
    const inked = occupied(grid);
    for (let f = 0; f < index.count; f += 3) {
      const t = [index.getX(f), index.getX(f + 1), index.getX(f + 2)];
      if (!corners(place, t, q)) continue;
      const ex = q[2] - q[0], ey = q[3] - q[1], gx = q[4] - q[0], gy = q[5] - q[1], area = ex * gy - ey * gx;
      if (abs(area) < 1e-6) continue;
      const u = t.map(i => uv.getX(i)), v = t.map(i => uv.getY(i)), box = [Infinity, Infinity, -Infinity, -Infinity], slack = 1.2 / abs(area) * max(hypot(ex, ey), hypot(gx, gy), hypot(gx - ex, gy - ey));
      const x0 = max(grid.wrap ? -Infinity : -grid.w * grid.cell, min(q[0], q[2], q[4])), x1 = max(q[0], q[2], q[4]), y0 = max(-.5 * grid.h * grid.cell, min(q[1], q[3], q[5])), y1 = min(.5 * grid.h * grid.cell, max(q[1], q[3], q[5]));
      for (let y = floor(y0) + .5; y < y1 + 1; y++) for (let x = floor(x0) + .5; x < x1 + 1; x++) {
        if (!inked(x, y)) continue;
        const b = ((x - q[0]) * gy - (y - q[1]) * gx) / area, c = (ex * (y - q[1]) - ey * (x - q[0])) / area, a = 1 - b - c;
        if (min(a, b, c) < -slack) continue;
        const s = a * u[0] + b * u[1] + c * u[2], r = a * v[0] + b * v[1] + c * v[2];
        box[0] = min(box[0], s);
        box[1] = min(box[1], r);
        box[2] = max(box[2], s);
        box[3] = max(box[3], r);
      }
      if (box[0] > box[2]) continue;
      // Millimetres to one unit of the map, along both of its sides.
      const du = u[1] - u[0], dv = v[1] - v[0], eu = u[2] - u[0], ev = v[2] - v[0], det = du * ev - dv * eu;
      if (abs(det) < 1e-14) continue;
      const mm = [hypot(ev * ex - dv * gx, ev * ey - dv * gy) / abs(det), hypot(du * gx - eu * ex, du * gy - eu * ey) / abs(det)];
      faces.push(...t);
      t.forEach(i => parent.has(i) || parent.set(i, i));
      for (const i of t.slice(1)) parent.set(root(i), root(t[0]));
      found.push({ i: t[0], box, mm, area: abs(area) });
    }
  }
  if (!faces.length) return null;
  const pieces = new Map();
  for (const { i, box, mm, area } of found) {
    const key = root(i), had = pieces.get(key);
    if (!had) pieces.set(key, { box, sum: [area * mm[0], area * mm[1]], area });
    else {
      had.box = both({ box: had.box, mm: [0, 0] }, { box, mm }).box;
      had.area += area;
      for (const k of [0, 1]) had.sum[k] += area * mm[k];
    }
  }
  const parts = [...pieces.values()].map(({ box, sum, area }) => ({ box, mm: sum.map(s => s / area) }));
  // Join what one picture can show, and more when the shader can't hold them all.
  for (;;) {
    let least = Infinity, pair;
    for (let i = 0; i < parts.length; i++) for (let j = 0; j < i; j++) {
      const [a, b] = spans(both(parts[i], parts[j])), grown = max(a, b);
      if (grown < least) [least, pair] = [grown, [i, j]];
    }
    if (!pair || (least > most && parts.length <= PARTS)) break;
    parts[pair[1]] = both(parts[pair[0]], parts[pair[1]]);
    parts.splice(pair[0], 1);
  }
  // A band is long and low, so it gets a few pictures side by side.
  for (const part of [...parts]) {
    const way = spans(part), side = way[0] > way[1] ? 0 : 1, times = min(3, ceil(way[side] / most), PARTS - parts.length + 1);
    if (times < 2 || way[side] < 2 * way[1 - side]) continue;
    const { box, mm } = part, long = (box[side + 2] - box[side]) / times;
    parts.splice(parts.indexOf(part), 1, ...Array.from({ length: times }, (_, i) => ({ mm, box: box.map((x, k) => k % 2 !== side ? x : box[side] + long * (i + (k > 1))) })));
  }
  const windows = parts.map(part => {
    const { box: [a, b, c, d], mm } = part, edge = mm.map(m => MARGIN / m);
    return { u: a - edge[0], v: b - edge[1], size: c - a + 2 * edge[0], high: d - b + 2 * edge[1], mm };
  });
  return { windows, faces, wide: max(...windows.map(({ size, high, mm }) => max(size * mm[0], high * mm[1]))) };
}

// Whether a drawing has ink within the millimetre around a place.
function occupied({ w, h, cell, wrap, data }) {
  const n = ceil(w * cell) + 1, m = ceil(h * cell) + 1, bins = new Uint8Array(n * m);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (data[4 * (j * w + i) + 3] > 300) bins[floor(j * cell) * n + floor(i * cell)] = 1;
  const wide = w * cell;
  return (x, y) => {
    let a = x + .5 * wide;
    const b = floor(y + .5 * h * cell);
    if (wrap) a = (a % wide + wide) % wide;
    return b >= 0 && b < m && a >= 0 && a < n && bins[b * n + floor(a)] === 1;
  };
}

/** Call `visit(texel, out)` for each texel of a window. `read(k, x, y, out)` puts the ink of drawing `k` over `out`. */
export function scanInk({ uv, index }, places, faces, window, width, read, visit) {
  const out = new Float64Array(4), q = places.map(() => new Float64Array(6)), on = places.map(() => false), last = [-1, -1, -1];
  const paint = (texel, t, w) => {
    if (t[0] !== last[0] || t[1] !== last[1] || t[2] !== last[2]) {
      for (let k = 0; k < places.length; k++) on[k] = !!corners(places[k], t, q[k]);
      [last[0], last[1], last[2]] = t;
    }
    out.fill(0);
    for (let k = 0; k < places.length; k++) if (on[k]) read(k, w[0] * q[k][0] + w[1] * q[k][2] + w[2] * q[k][4], w[0] * q[k][1] + w[1] * q[k][3] + w[2] * q[k][5], out);
    visit(texel, out);
  };
  // The whole map at once is for others to filter.
  if (!window.mm) return raster(uv, faces, window, width, paint);
  const done = new Uint8Array(width * width);
  raster(uv, faces, window, width, (texel, t, w) => {
    done[texel] = 1;
    paint(texel, t, w);
  });
  // Past a seam of the map the drawing goes on as its last triangle has it. Else a
  // smaller copy of the picture, or a pixel that sees the skin aslant, takes in bare skin there.
  const { u, v, size, high = size, mm } = window, tx = size * mm[0] / width, ty = high * mm[1] / width, far = new Float32Array(width * width).fill(MARGIN);
  for (const t of seams(index, faces)) {
    const X = t.map(i => ((uv.getX(i) - u) * width / size - .5) * tx), Y = t.map(i => ((uv.getY(i) - v) * width / high - .5) * ty), area = (X[1] - X[0]) * (Y[2] - Y[0]) - (Y[1] - Y[0]) * (X[2] - X[0]);
    if (abs(area) < 1e-6) continue;
    const ex = X[1] - X[0], ey = Y[1] - Y[0], long = ex * ex + ey * ey, w = [0, 0, 0];
    for (let j = max(0, ceil((min(Y[0], Y[1]) - MARGIN) / ty)); j < width && j * ty < max(Y[0], Y[1]) + MARGIN; j++) for (let i = max(0, ceil((min(X[0], X[1]) - MARGIN) / tx)); i < width && i * tx < max(X[0], X[1]) + MARGIN; i++) {
      const o = j * width + i, x = i * tx - X[0], y = j * ty - Y[0];
      if (done[o]) continue;
      const s = max(0, min(1, (x * ex + y * ey) / long)), d = hypot(x - s * ex, y - s * ey);
      if (d >= far[o]) continue;
      far[o] = d;
      w[1] = (x * (Y[2] - Y[0]) - y * (X[2] - X[0])) / area;
      w[2] = (ex * y - ey * x) / area;
      w[0] = 1 - w[1] - w[2];
      paint(o, t, w);
    }
  }
}

// Triangles with a side where the map ends, that side first.
const known = new WeakMap();
function seams(index, faces) {
  if (known.has(faces)) return known.get(faces);
  const count = 1 + faces.reduce((a, b) => max(a, b), 0), key = (a, b) => a * count + b, ways = new Set(), out = [];
  // The triangle on the other side runs the other way along it.
  for (let f = 0; f < index.count; f += 3) for (let k = 0; k < 3; k++) {
    const a = index.getX(f + k), b = index.getX(f + (k + 1) % 3);
    if (a < count && b < count) ways.add(key(a, b));
  }
  for (let f = 0; f < faces.length; f += 3) for (let k = 0; k < 3; k++) {
    const t = [faces[f + k], faces[f + (k + 1) % 3], faces[f + (k + 2) % 3]];
    if (!ways.has(key(t[1], t[0]))) out.push(t);
  }
  known.set(faces, out);
  return out;
}
