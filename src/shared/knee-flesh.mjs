// The flesh round a knee as a soft solid that keeps its volume. A cage of small
// cells lies between the bones and the skin, from the middle of the thigh to the
// middle of the calf. It is bent once, from the straight leg to the deepest squat,
// in fixed steps, and what the skin does at each angle is kept. A pose reads that,
// so it depends on the angle alone and costs a weighted sum.
//
// Lengths are millimetres on the straight leg: `across` outwards, `along` up the
// thigh from the joint and `back`. A bent leg is seen in the plane that halves it:
// x across, y into the fold, z from the calf to the thigh.
import { MathUtils } from 'three';
import { finish, missing, shared } from './pose-grid.mjs';

const { smoothstep, clamp, lerp } = MathUtils;
const { abs, ceil, cos, floor, hypot, max, min, sin, sqrt, PI } = Math;

// Rings along the leg, close together where it folds, and three layers from bone to skin.
const HALF = [9, 18, 27, 37, 48, 60, 73, 88, 105, 124, 145, 168, 192, 216, 240];
export const RINGS = [...HALF.map(a => -a).reverse(), 0, ...HALF];
const ROUND = 20, LAYERS = 3, NR = RINGS.length, MIDDLE = HALF.length;
const node = (i, j, k) => (i * ROUND + (j + ROUND) % ROUND) * LAYERS + k;
const COUNT = NR * ROUND * LAYERS;
// Stiffness against a change of volume, of flesh and of the fat behind the knee, where 1 is
// that against shear. Then how hard skin meets skin and flesh meets bone, how firmly flesh
// is held to its limb, how much it resists moving on, how evenly skin runs along the leg and how much more so behind the knee.
const VOLUME = 100, FAT = 50, TOUCH = 60, BONE = 80, HOLD = 6, DRAG = 1, TAUT = 9, CREASE = 6;
// Degrees of bend from one shape to the next, how many there are, and passes over the cage for each.
const STEP = 10, STEPS = 16, ROUNDS = 14;

const step = 6, wide = 45, long = 50, X0 = -132;   // the heights of the two pads
const none = -1e9;

// Where a ray from the middle of the bone meets the skin.
export function radii(points, triangles) {
  const out = new Float64Array(NR * ROUND);
  for (let k = 0; k < triangles.length; k += 3) {
    const a = points[triangles[k]], b = points[triangles[k + 1]], c = points[triangles[k + 2]];
    const low = min(a.along, b.along, c.along), high = max(a.along, b.along, c.along);
    for (let i = 0; i < NR; i++) {
      if (RINGS[i] < low || RINGS[i] > high) continue;
      for (let j = 0; j < ROUND; j++) {
        const t = 2 * PI * j / ROUND, dx = cos(t), dz = sin(t);
        // Solve o + r d = a + u (b - a) + v (c - a) with o on the axis.
        const e1 = [b.across - a.across, b.along - a.along, b.back - a.back], e2 = [c.across - a.across, c.along - a.along, c.back - a.back];
        const px = -dz * e2[1], py = dz * e2[0] - dx * e2[2], pz = dx * e2[1];
        const det = e1[0] * px + e1[1] * py + e1[2] * pz;
        if (abs(det) < 1e-9) continue;
        const sx = -a.across, sy = RINGS[i] - a.along, sz = -a.back, u = (sx * px + sy * py + sz * pz) / det;
        if (u < -1e-6 || u > 1 + 1e-6) continue;
        const qx = sy * e1[2] - sz * e1[1], qy = sz * e1[0] - sx * e1[2], qz = sx * e1[1] - sy * e1[0], v = (dx * qx + dz * qz) / det;
        if (v < -1e-6 || u + v > 1 + 1e-6) continue;
        const r = (e2[0] * qx + e2[1] * qy + e2[2] * qz) / det;
        if (r > out[i * ROUND + j]) out[i * ROUND + j] = r;
      }
    }
  }
  // The skin of the leg can end just short of the last ring.
  for (const [i, by] of [[0, 1], [NR - 1, -1]]) for (let j = 0; j < ROUND; j++) {
    let k = i;
    while (!out[k * ROUND + j]) k += by;
    for (let q = i; q !== k; q += by) out[q * ROUND + j] = out[k * ROUND + j];
  }
  return out;
}

// The bones as short rounded bars in the plane of the bend, each with a half width
// `wide` about `x`. `size` holds how much flesh lies in front of them on this leg.
// The kneecap follows two thirds of the bend and sinks between the ends of the thigh bone.
export function bones(half, size) {
  const S = sin(half), C = cos(half), thigh = (along, back) => [along * S + back * C, along * C - back * S], calf = (along, back) => [-along * S + back * C, along * C + back * S];
  const { cap, shin, thick, broad } = size, turn = half / 3, sink = 7 * smoothstep(half, .3, 1.1);
  const radius = hypot(23.6, cap - 15) - sink, lean = Math.atan2(23.6, cap - 15) - turn;
  const mid = [-radius * cos(lean), radius * sin(lean)], tilt = [-sin(turn), cos(turn)];
  // `tilt` runs up the kneecap: it stands upright on the straight leg.
  const top = [mid[0] + 13 * tilt[0] * -1, mid[1] + 13 * tilt[1]], apex = [mid[0] + 15 * tilt[0], mid[1] - 15 * tilt[1]];
  const bump = calf(-50.5, -(shin - 9)), front = thigh(48, -(cap - 24));
  return [
    { a: thigh(8, -6), b: thigh(8, 8), r: 24, x: .5 * broad, wide: .5 * broad },
    { a: thigh(8, -6), b: thigh(8, 8), r: 24, x: -.5 * broad, wide: .5 * broad },
    { a: calf(-22, -8), b: calf(-22, 10), r: 17, x: 0, wide: .95 * broad },
    { a: calf(-30, 0), b: calf(-130, 0), r: 13, x: 0, wide: 13 },
    { a: thigh(20, 0), b: thigh(130, 0), r: 13, x: 0, wide: 13 },
    { a: top, b: apex, r: 10, x: 0, wide: 21 },
    { a: apex, b: bump, r: 5, x: 0, wide: 14 },
    { a: top, b: front, r: 5, x: 0, wide: 17 },
  ];
}

// How far a bar reaches from `o` in the direction `d` (unit), or -1.
const at = new Float64Array(3);
function inside({ a, b, r, x, wide }, px, py, pz) {
  const vy = b[0] - a[0], vz = b[1] - a[1], t = clamp(((py - a[0]) * vy + (pz - a[1]) * vz) / (vy * vy + vz * vz), 0, 1);
  const s = r / wide, dx = (px - x) * s, dy = py - a[0] - t * vy, dz = pz - a[1] - t * vz, d = sqrt(dx * dx + dy * dy + dz * dz);
  at[0] = dx * s; at[1] = dy; at[2] = dz;
  return d - r;
}
// The bars are convex, so bisect between a point inside and one beyond. Nothing nearer than `past` is of use.
function exit(bar, o, d, past) {
  let best = 75;
  while (best >= 0 && best > past - 5 && inside(bar, o[0] + best * d[0], o[1] + best * d[1], o[2] + best * d[2]) >= 0) best -= 5;
  if (best < 0 || best <= past - 5) return -1;
  let low = best, high = best + 5;
  for (let k = 0; k < 8; k++) {
    const m = (low + high) / 2;
    if (inside(bar, o[0] + m * d[0], o[1] + m * d[1], o[2] + m * d[2]) < 0) low = m; else high = m;
  }
  return high;
}

// The corners of a tetrahedron across from each of its own, and which of the 27 places round one point another has.
const ACROSS = [[1, 3, 2], [0, 2, 3], [0, 3, 1], [0, 1, 2]];
const beside = (n, m) => {
  const row = ROUND * LAYERS, turn = (floor(m / LAYERS) - floor(n / LAYERS) + 1 + 3 * ROUND) % ROUND;
  return 9 * (floor(m / row) - floor(n / row) + 1) + 3 * turn + m % LAYERS - n % LAYERS + 1;
};

/** The cage of one straight leg, from how far its skin lies from the bone. */
export function fleshCage(skin) {
  const of = (i, j) => skin[i * ROUND + (j + ROUND) % ROUND];
  const front = 3 * ROUND / 4, near = along => RINGS.reduce((best, a, i) => abs(a - along) < abs(RINGS[best] - along) ? i : best, 0);
  const size = { cap: of(near(24), front), shin: of(near(-50), front), thick: of(near(73), front), broad: .5 * (of(near(9), 0) + of(near(9), ROUND / 2)) - 9 };
  const still = bones(0, size), rest = new Float64Array(3 * COUNT), solid = new Float64Array(NR * ROUND).fill(13), slack = new Float64Array(NR * ROUND);
  for (let i = 0; i < NR; i++) for (let j = 0; j < ROUND; j++) {
    const t = 2 * PI * j / ROUND, d = [cos(t), sin(t), 0];
    for (const bar of still) solid[i * ROUND + j] = max(solid[i * ROUND + j], exit(bar, [0, 0, RINGS[i]], d, solid[i * ROUND + j]));
  }
  // Round the steps from one bone to the next, or the cells there are slivers.
  let round = solid;
  for (let pass = 0; pass < 3; pass++) round = round.map((v, k) => {
    const i = floor(k / ROUND), j = k % ROUND, get = (a, b) => round[clamp(a, 0, NR - 1) * ROUND + (b + ROUND) % ROUND];
    return .4 * v + .15 * (get(i - 1, j) + get(i + 1, j) + get(i, j - 1) + get(i, j + 1));
  });
  for (let i = 0; i < NR; i++) for (let j = 0; j < ROUND; j++) {
    const t = 2 * PI * j / ROUND, d = [cos(t), sin(t), 0], R = of(i, j), bone = min(round[i * ROUND + j], R - 6, .8 * R);
    slack[i * ROUND + j] = max(0, solid[i * ROUND + j] - bone);
    for (let k = 0; k < LAYERS; k++) {
      const r = lerp(bone, R, [0, .55, 1][k]), n = 3 * node(i, j, k);
      rest[n] = r * d[0]; rest[n + 1] = r * d[1]; rest[n + 2] = RINGS[i];
    }
  }
  // Five tetrahedra in each cell, mirrored from one to the next so that they meet.
  const tets = [];
  for (let i = 0; i + 1 < NR; i++) for (let j = 0; j < ROUND; j++) for (let k = 0; k + 1 < LAYERS; k++) {
    const c = [0, 1, 2, 3, 4, 5, 6, 7].map(b => node(i + (b & 1), j + (b >> 1 & 1), k + (b >> 2)));
    for (const t of (i + j + k) % 2 ? [[1, 0, 3, 5], [2, 0, 6, 3], [4, 0, 5, 6], [7, 3, 6, 5], [0, 3, 5, 6]] : [[0, 1, 2, 4], [3, 1, 7, 2], [5, 1, 4, 7], [6, 2, 7, 4], [1, 2, 4, 7]]) tets.push(t.map(b => c[b]));
  }
  // What the points next to a point pull it with, by where they lie in the cage, and the faces across from it.
  const pull = new Float64Array(27 * COUNT), faces = Array.from({ length: COUNT }, () => []), g = new Float64Array(12);
  const middle = (t, c) => (rest[3 * t[0] + c] + rest[3 * t[1] + c] + rest[3 * t[2] + c] + rest[3 * t[3] + c]) / 4;
  for (const t of tets) {
    for (let a = 0; a < 4; a++) {
      const [p, q, r] = ACROSS[a], u = 3 * t[p], v = 3 * t[q], w = 3 * t[r];
      const ax = rest[v] - rest[u], ay = rest[v + 1] - rest[u + 1], az = rest[v + 2] - rest[u + 2], bx = rest[w] - rest[u], by = rest[w + 1] - rest[u + 1], bz = rest[w + 2] - rest[u + 2];
      g[3 * a] = ay * bz - az * by; g[3 * a + 1] = az * bx - ax * bz; g[3 * a + 2] = ax * by - ay * bx;
    }
    const top = 3 * t[3], foot = 3 * t[0], six = g[9] * (rest[top] - rest[foot]) + g[10] * (rest[top + 1] - rest[foot + 1]) + g[11] * (rest[top + 2] - rest[foot + 2]), volume = abs(six) / 6;
    // The hollow behind the knee is filled with loose fat that gives way.
    const loose = (1 - smoothstep(abs(middle(t, 2)), 25, 80)) * smoothstep(middle(t, 1), 5, 25);
    for (let a = 0; a < 4; a++) {
      const [p, q, r] = ACROSS[a];
      faces[t[a]].push(t[p], t[six > 0 ? q : r], t[six > 0 ? r : q], volume, loose);
      for (let b = 0; b < 4; b++) pull[27 * t[a] + beside(t[a], t[b])] += (g[3 * a] * g[3 * b] + g[3 * a + 1] * g[3 * b + 1] + g[3 * a + 2] * g[3 * b + 2]) / (36 * volume);
    }
  }
  return { rest, size, slack, pull, faces, tets };
}

// A joint that turns by a share of the bend: 1 the thigh, -1 the calf, 0 halfway.
export function turned(across, along, back, half, way, out) {
  const S = sin(way * half), C = cos(half * way);
  out[0] = across; out[1] = along * S + back * C; out[2] = along * C - back * S;
  return out;
}

/** Bends the cage, whose points are then in `now`, in steps of ten degrees. Goes on in short turns; returns the skin of the cage at each angle from 0. */
export function* bendCage(cage) {
  const { rest, size, slack, pull, faces } = cage, x = cage.now = rest.slice(), shapes = [skinOf(x)], turn = STEP * PI / 360;
  // Flatten the lists for speed.
  const linkAt = new Uint32Array(COUNT + 1), faceAt = new Uint32Array(COUNT + 1), linkTo = [], linkBy = [], faceOf = [], volume = [], firm = [], own = new Float64Array(COUNT);
  for (let n = 0; n < COUNT; n++) {
    own[n] = pull[27 * n + 13];
    for (let b = 0; b < 27; b++) if (b !== 13 && pull[27 * n + b]) {
      const i = floor(n / ROUND / LAYERS), j = floor(n / LAYERS) % ROUND;
      linkTo.push(3 * node(i + floor(b / 9) - 1, j + floor(b / 3) % 3 - 1, n % LAYERS + b % 3 - 1));
      linkBy.push(pull[27 * n + b]);
    }
    linkAt[n + 1] = linkTo.length;
    for (let f = 0; f < faces[n].length; f += 5) { faceOf.push(3 * faces[n][f], 3 * faces[n][f + 1], 3 * faces[n][f + 2]); volume.push(faces[n][f + 3]); firm.push(VOLUME * (FAT / VOLUME) ** faces[n][f + 4]); }
    faceAt[n + 1] = volume.length;
  }
  const to = Uint32Array.from(linkTo), by = Float64Array.from(linkBy), tri = Uint32Array.from(faceOf), size0 = Float64Array.from(volume), firmness = Float64Array.from(firm);
  // What holds each point: 2 goes with its bone, below that a spring to it.
  const held = new Float64Array(COUNT), way = new Float64Array(COUNT), taut = new Float64Array(COUNT), free = [];
  for (let i = 0; i < NR; i++) for (let j = 0; j < ROUND; j++) for (let k = 0; k < LAYERS; k++) {
    const n = node(i, j, k), far = abs(RINGS[i]), ahead = max(0, -sin(2 * PI * j / ROUND)), behind = max(0, sin(2 * PI * j / ROUND));
    way[n] = 2 * smoothstep(RINGS[i], -50, 50) - 1;
    taut[n] = TAUT + CREASE * (1 - smoothstep(far, 40, 90)) * behind;
    held[n] = i === 0 || i === NR - 1 || !k && far > 130 ? 2 : k ? 0 : smoothstep(far, lerp(15, 45, ahead), lerp(90, 130, ahead)) ** 2;
    if (held[n] < 2) free.push(n);
  }
  const goal = new Float64Array(3 * COUNT), start = new Float64Array(3 * COUNT), tmp = [0, 0, 0], wall = new Float64Array(4 * COUNT), heights = new Float64Array(2 * wide * long);
  // The skin runs smoothly along the leg: the middle of its neighbours, seen from each point.
  const between = i => (RINGS[i] - RINGS[i - 1]) / (RINGS[i + 1] - RINGS[i - 1]), lean = new Float64Array(3 * COUNT), mean = new Float64Array(3 * COUNT);
  for (const n of free) if (n % LAYERS === LAYERS - 1) for (let c = 0; c < 3; c++) lean[3 * n + c] = lerp(rest[3 * (n - ROUND * LAYERS) + c], rest[3 * (n + ROUND * LAYERS) + c], between(floor(n / ROUND / LAYERS))) - rest[3 * n + c];
  for (let k = 1; k <= STEPS; k++) {
    const half = k * turn, bars = bones(half, size);
    for (let n = 0; n < COUNT; n++) {
      const o = 3 * n;
      turned(rest[o], rest[o + 2], rest[o + 1], half, Math.sign(RINGS[floor(n / LAYERS / ROUND)]), tmp).forEach((v, c) => { goal[o + c] = v; });
      turned(lean[o], lean[o + 2], lean[o + 1], half, way[n], tmp).forEach((v, c) => { mean[o + c] = v; });
      if (held[n] === 2) for (let c = 0; c < 3; c++) x[o + c] = goal[o + c];
      else {
        // Carry the last shape on with the limb it belongs to.
        const by = way[n] * turn, S = sin(by), C = cos(by), y = x[o + 1], z = x[o + 2];
        x[o + 1] = y * C + z * S;
        x[o + 2] = z * C - y * S;
      }
    }
    start.set(x);
    for (let round = 0; round < ROUNDS; round++) {
      touch(x, heights);
      if (round % 3 === 0) against(x, bars, half, wall, slack, goal);
      for (let q = 0; q < free.length; q++) relax(free[round % 2 ? free.length - 1 - q : q]);
      if (round % 4 === 3) yield;
    }
    shapes.push(skinOf(x));
    yield;
  }
  // Even out what is left of sudden folds between one angle and the next, each seen from its limb.
  for (let pass = 0; pass < 2; pass++) {
    const was = shapes.map(s => s.slice());
    for (let k = 1; k < STEPS; k++) for (let o = 0; o < was[k].length; o += 3) {
      const a = was[k - 1], b = was[k + 1], C = cos(turn), S = Math.sign(RINGS[floor(o / 3 / ROUND)]) * sin(turn), to = shapes[k];
      to[o] = .5 * to[o] + .25 * (a[o] + b[o]);
      to[o + 1] = .5 * to[o + 1] + .25 * ((a[o + 1] + b[o + 1]) * C + (a[o + 2] - b[o + 2]) * S);
      to[o + 2] = .5 * to[o + 2] + .25 * ((a[o + 2] + b[o + 2]) * C - (a[o + 1] - b[o + 1]) * S);
    }
  }
  return shapes;

  function relax(n) {
    const o = 3 * n, px = x[o], py = x[o + 1], pz = x[o + 2], w = own[n];
    let fx = -w * px, fy = -w * py, fz = -w * pz, xx = w, yy = w, zz = w, xy = 0, xz = 0, yz = 0;
    for (let e = linkAt[n]; e < linkAt[n + 1]; e++) {
      const m = to[e], v = by[e];
      fx -= v * x[m]; fy -= v * x[m + 1]; fz -= v * x[m + 2];
    }
    for (let f = faceAt[n]; f < faceAt[n + 1]; f++) {
      const a = tri[3 * f], b = tri[3 * f + 1], c = tri[3 * f + 2], v = size0[f], s = 1 / (6 * v);
      const ax = x[a], ay = x[a + 1], az = x[a + 2], ux = x[b] - ax, uy = x[b + 1] - ay, uz = x[b + 2] - az, vx = x[c] - ax, vy = x[c + 1] - ay, vz = x[c + 2] - az;
      const gx = s * (uy * vz - uz * vy), gy = s * (uz * vx - ux * vz), gz = s * (ux * vy - uy * vx);
      const firmly = firmness[f], force = firmly * v, push = force * (gx * (px - ax) + gy * (py - ay) + gz * (pz - az) - 1 - 1 / firmly);
      fx -= push * gx; fy -= push * gy; fz -= push * gz;
      xx += force * gx * gx; yy += force * gy * gy; zz += force * gz * gz; xy += force * gx * gy; xz += force * gx * gz; yz += force * gy * gz;
    }
    const layer = n % LAYERS;
    // Springs: their strength in all and the sum of where they pull.
    let k = DRAG * w, kx = k * start[o], ky = k * start[o + 1], kz = k * start[o + 2];
    if (!layer) {
      const h = HOLD * held[n] * w;
      k += h; kx += h * goal[o]; ky += h * goal[o + 1]; kz += h * goal[o + 2];
      const a = 4 * n, nx = wall[a], ny = wall[a + 1], nz = wall[a + 2];
      if (nx || ny || nz) {
        const d = nx * px + ny * py + nz * pz - wall[a + 3];
        if (d < 0) {
          const b = BONE * w;
          fx -= b * d * nx; fy -= b * d * ny; fz -= b * d * nz;
          xx += b * nx * nx; yy += b * ny * ny; zz += b * nz * nz; xy += b * nx * ny; xz += b * nx * nz; yz += b * ny * nz;
        }
      }
    } else if (layer === LAYERS - 1) {
      const row = 3 * ROUND * LAYERS, i = floor(3 * n / row), t = between(i), a = o - row, b = o + row, ring = i - MIDDLE;
      const h = taut[n] * w;
      k += h; kx += h * (lerp(x[a], x[b], t) - mean[o]); ky += h * (lerp(x[a + 1], x[b + 1], t) - mean[o + 1]); kz += h * (lerp(x[a + 2], x[b + 2], t) - mean[o + 2]);
      if (ring) {
        const other = across(px, py, ring > 0 ? 0 : 1), over = ring > 0 ? other - pz : pz - other;
        if (other > none && over > 0 && over < 60) {
          const h = .5 * TOUCH * w;
          fz += Math.sign(ring) * h * over;
          zz += h;
        }
      }
    }
    fx += kx - k * px; fy += ky - k * py; fz += kz - k * pz;
    xx += k; yy += k; zz += k;
    const A = yy * zz - yz * yz, B = xz * yz - xy * zz, C = xy * yz - xz * yy, det = xx * A + xy * B + xz * C;
    x[o] = px + (A * fx + B * fy + C * fz) / det;
    x[o + 1] = py + (B * fx + (xx * zz - xz * xz) * fy + (xy * xz - xx * yz) * fz) / det;
    x[o + 2] = pz + (C * fx + (xy * xz - xx * yz) * fy + (xx * yy - xy * xy) * fz) / det;
  }

  // The height of the pad across the fold at a place, if it is there.
  function across(px, py, pad) {
    const u = (px - X0) / step, v = py / step, i = floor(u), j = floor(v);
    if (i < 0 || j < 0 || i >= wide - 1 || j >= long - 1) return none;
    const k = pad * wide * long + j * wide + i, a = heights[k], b = heights[k + 1], c = heights[k + wide], d = heights[k + wide + 1];
    if (a === none || b === none || c === none || d === none) return none;
    return lerp(lerp(a, b, u - i), lerp(c, d, u - i), v - j);
  }
}

const skinOf = x => Float32Array.from({ length: 3 * NR * ROUND }, (_, k) => x[3 * (floor(k / 3) * LAYERS + LAYERS - 1) + k % 3]);

// The top of the calf and the underside of the thigh over the plane that halves the bend.
function touch(x, heights) {
  heights.fill(none);
  for (let i = 0; i + 1 < NR; i++) {
    if (i === MIDDLE - 1 || i === MIDDLE) continue;
    const thigh = i >= MIDDLE, base = thigh ? wide * long : 0, sign = thigh ? -1 : 1;
    for (let j = 0; j < ROUND; j++) for (const [a, b, c] of [[node(i, j, 2), node(i + 1, j, 2), node(i, j + 1, 2)], [node(i + 1, j, 2), node(i + 1, j + 1, 2), node(i, j + 1, 2)]]) {
      const ax = (x[3 * a] - X0) / step, ay = x[3 * a + 1] / step, az = x[3 * a + 2], bx = (x[3 * b] - X0) / step - ax, by = x[3 * b + 1] / step - ay, cx = (x[3 * c] - X0) / step - ax, cy = x[3 * c + 1] / step - ay;
      const area = bx * cy - by * cx;
      // Faces that look at the other pad.
      if (sign * area >= -1e-9) continue;
      const bz = x[3 * b + 2] - az, cz = x[3 * c + 2] - az;
      for (let v = max(0, ceil(ay + min(0, by, cy))); v <= min(long - 1, ay + max(0, by, cy)); v++) for (let u = max(0, ceil(ax + min(0, bx, cx))); u <= min(wide - 1, ax + max(0, bx, cx)); u++) {
        const s = ((u - ax) * cy - (v - ay) * cx) / area, t = (bx * (v - ay) - by * (u - ax)) / area;
        if (s < -1e-6 || t < -1e-6 || s + t > 1.000001) continue;
        const z = az + s * bz + t * cz, k = base + v * wide + u;
        if (heights[k] === none || sign * (z - heights[k]) > 0) heights[k] = z;
      }
    }
  }
}

// The plane of bone that each point next to it may not pass.
const o = [0, 0, 0], d = [0, 0, 0];
function against(x, bars, half, wall, slack, goal) {
  wall.fill(0);
  const S = sin(half), C = cos(half);
  for (let i = 0; i < NR; i++) {
    if (abs(RINGS[i]) > 130) continue;
    for (let j = 0; j < ROUND; j++) {
      const n = node(i, j, 0), px = x[3 * n], py = x[3 * n + 1], pz = x[3 * n + 2];
      // Out from the nearest point on the middle of its bone, towards the side it
      // belongs to: a point that has slipped behind a bone comes back the way it went.
      const s = Math.sign(RINGS[i]) || (pz >= 0 ? 1 : -1), t = max(0, py * S + s * pz * C);
      o[1] = t * S; o[2] = s * t * C;
      const own = abs(RINGS[i]), hx = goal[3 * n], hy = goal[3 * n + 1] - own * S, hz = goal[3 * n + 2] - s * own * C, side = hypot(hx, hy, hz) || 1;
      let ux = px, uy = py - o[1], uz = pz - o[2];
      const by = (ux * hx + uy * hy + uz * hz) / side;
      if (by < 4) { ux += (4 - by) * hx / side; uy += (4 - by) * hy / side; uz += (4 - by) * hz / side; }
      const l0 = hypot(ux, uy, uz) || 1;
      d[0] = ux / l0; d[1] = uy / l0; d[2] = uz / l0;
      const far = (px - o[0]) * d[0] + (py - o[1]) * d[1] + (pz - o[2]) * d[2];
      let most = -1, best;
      for (const bar of bars) {
        const e = exit(bar, o, d, most);
        if (e > most) { most = e; best = bar; }
      }
      if (most < 0 || far > most + 6) continue;
      const ex = o[0] + most * d[0], ey = o[1] + most * d[1], ez = o[2] + most * d[2];
      inside(best, ex, ey, ez);
      const l = hypot(at[0], at[1], at[2]) || 1, a = 4 * n;
      wall[a] = at[0] / l; wall[a + 1] = at[1] / l; wall[a + 2] = at[2] / l;
      wall[a + 3] = wall[a] * ex + wall[a + 1] * ey + wall[a + 2] * ez - slack[i * ROUND + j];
    }
  }
}

// The four weights of a smooth curve through evenly spaced points, and of its slope.
const curve = t => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];
const slope = t => [-((1 - t) ** 2) / 2, (3 * t * t - 4 * t) / 2, (-3 * t * t + 2 * t + 1) / 2, t * t / 2];
const ringAt = i => clamp(i, 0, NR - 1);

// Where the point (u, v) of the cage's skin lies, with both directions along it.
function onSkin(shape, u, v, out) {
  const i = floor(u), j = floor(v), a = curve(u - i), b = curve(v - j), da = slope(u - i), db = slope(v - j);
  out.fill(0);
  for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) {
    const n = 3 * (ringAt(i + p - 1) * ROUND + (j + q - 1 + 2 * ROUND) % ROUND), w = a[p] * b[q], x = da[p] * b[q], y = a[p] * db[q];
    for (let c = 0; c < 3; c++) { out[c] += w * shape[n + c]; out[3 + c] += x * shape[n + c]; out[6 + c] += y * shape[n + c]; }
  }
  out[9] = out[4] * out[8] - out[5] * out[7]; out[10] = out[5] * out[6] - out[3] * out[8]; out[11] = out[3] * out[7] - out[4] * out[6];
  const l = hypot(out[9], out[10], out[11]) || 1;
  out[9] /= l; out[10] /= l; out[11] /= l;
}

/**
 * How far the flesh moves each point of the skin from where its joints alone would
 * take it, at each angle: `points` are { across, along, back } with what each of three joints,
 * [thigh, half, calf], has as its `share` and sees as the same three lengths, `from`.
 */
export function carry(shapes, points) {
  const out = shapes.map(() => new Float32Array(3 * points.length)), f = new Float64Array(12), g = new Float64Array(12), p = [0, 0, 0];
  points.forEach(({ across, along, back, share, from }, n) => {
    const fade = 1 - smoothstep(abs(along), 190, 232);
    if (!fade) return;
    let low = 0, high = NR - 1.001;
    for (let k = 0; k < 24; k++) {
      const u = (low + high) / 2, i = floor(u), a = curve(u - i);
      if (a.reduce((sum, w, q) => sum + w * RINGS[ringAt(i + q - 1)], 0) < along) low = u; else high = u;
    }
    const u = (low + high) / 2, want = Math.atan2(back, across) * ROUND / (2 * PI);
    let v = want;
    for (let k = 0; k < 6; k++) {
      onSkin(shapes[0], u, (v + 2 * ROUND) % ROUND, f);
      const off = want - Math.atan2(f[1], f[0]) * ROUND / (2 * PI);
      v += off - ROUND * Math.round(off / ROUND);
    }
    v = (v + 2 * ROUND) % ROUND;
    onSkin(shapes[0], u, v, f);
    // The rest of the way to the point, along the skin and out of it.
    const dx = across - f[0], dy = back - f[1], dz = along - f[2], up = dx * f[9] + dy * f[10] + dz * f[11];
    const tx = dx - up * f[9], ty = dy - up * f[10], tz = dz - up * f[11];
    const uu = f[3] ** 2 + f[4] ** 2 + f[5] ** 2, vv = f[6] ** 2 + f[7] ** 2 + f[8] ** 2, uv = f[3] * f[6] + f[4] * f[7] + f[5] * f[8];
    const du = tx * f[3] + ty * f[4] + tz * f[5], dv = tx * f[6] + ty * f[7] + tz * f[8], det = uu * vv - uv * uv, a = (du * vv - dv * uv) / det, b = (dv * uu - du * uv) / det;
    shapes.forEach((shape, k) => {
      if (!k) return;
      onSkin(shape, u, v, g);
      const half = k * STEP * PI / 360;
      for (let c = 0; c < 3; c++) out[k][3 * n + c] = fade * (g[c] + a * g[3 + c] + b * g[6 + c] + up * g[9 + c]);
      [1, 0, -1].forEach((way, q) => {
        if (!share[q]) return;
        turned(...from[q], half, way, p);
        for (let c = 0; c < 3; c++) out[k][3 * n + c] -= fade * share[q] * p[c];
      });
    });
  });
  return out;
}

// The flesh takes over between these bends, so a walk costs nothing.
export const EASE = [66, 88];

// The last few legs that were bent. Both legs of a figure, and figures of one build, are the same.
const known = new Map(), begun = new Map();
function* bent(skin, key) {
  const shapes = yield* bendCage(fleshCage(skin));
  if (known.size > 3) known.delete(known.keys().next().value);
  known.set(key, shapes);
  return shapes;
}

/**
 * The flesh of both legs, each { levels, triangles }. Each answer moves the points of every
 * level of its leg, for half a bend in radians. Nothing while somebody only asks what is missing.
 */
export function kneeFlesh(legs) {
  const { key, solve } = shapeOf(legs);
  return !known.has(key) && missing(known, key, solve) ? null : finish(fleshOf(legs));
}
// The same in short steps.
export function* fleshOf(legs) {
  const { key, solve } = shapeOf(legs), shapes = known.get(key) ?? (yield* solve());
  return legs.map(({ levels }) => reader(shapes, levels));
}
function shapeOf(legs) {
  const [left, right] = legs.map(({ levels, triangles }) => radii(levels[0], triangles));
  const skin = left.map((r, k) => Math.round(5 * (r + right[k])) / 10), key = skin.join();
  return { key, solve: () => shared(begun, key, () => bent(skin, key)) };
}

function reader(shapes, levels) {
  const moves = levels.map(points => carry(shapes, points));
  // Writes how far each point goes on every level, and returns how much of the flesh takes part.
  return (half, shifts) => {
    const angle = half * 360 / PI, by = smoothstep(angle, ...EASE);
    if (!by) return 0;
    const at = min(angle / STEP, STEPS), k = min(floor(at), STEPS - 1), t = at - k;
    // A smooth curve through the four angles next to this one.
    const [a, b, c, d] = [((2 - t) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((4 - 3 * t) * t + 1) * t / 2, (t - 1) * t * t / 2].map(w => w * by);
    shifts.forEach((out, level) => {
      const [p, q, r, s] = [-1, 0, 1, 2].map(n => moves[level][clamp(k + n, 0, STEPS)]);
      for (let o = 0; o < out.length; o++) out[o] = a * p[o] + b * q[o] + c * r[o] + d * s[o];
    });
    return by;
  };
}
