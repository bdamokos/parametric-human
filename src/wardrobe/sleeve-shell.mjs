// Drape a long sleeve over the closing elbow. The sleeve is a tube of
// cloth sewn to the armhole and the cuff, and its shape depends only on
// the bend of the arm. Solve it once in the plane of the elbow, then hang
// both levels of detail and the sewn trims on the same surface.
//
// Local axes in metres, with the elbow joint at the origin. u runs along
// the bisector into the crook, v across it towards the forearm and s along
// the hinge. Material coordinates: t from the elbow towards the cuff and
// the angle q around the tube, 0 on the hinge and pi/2 inside the crook.
import { MathUtils } from 'three';

const { smoothstep, lerp } = MathUtils;
const { sin, cos, tan, sqrt, abs, min, max, hypot, atan2, exp, PI, round, floor } = Math;
const bell = d => exp(-d * d);
const softMin = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k / 4; };

export const around = 40;
const pitch = .0082, gap = .0016;

// Radius of the cut round the arm, as a mean and two harmonics at
// regular stations. This is all the solver has to know about a garment.
export function radius({ from, step, rows }, t, q) {
  const f = MathUtils.clamp((t - from) / step, 0, rows.length - 1.001), i = floor(f), w = f - i;
  const a = rows[i], b = rows[i + 1], at = j => lerp(a[j], b[j], w);
  return at(0) + at(1) * cos(q) + at(2) * sin(q) + at(3) * cos(2 * q) + at(4) * sin(2 * q);
}

// One half of the closed arm, mirrored about the bisector. a runs from
// the joint along the limb, w from its axis towards the crook.
function halfArm(profile, sign, half, reach) {
  const T = tan(half), alpha = PI / 2 - half, C = cos(half), S = sin(half);
  const mean = t => radius(profile, sign * t, PI / 4);
  const r0 = mean(0);
  const closing = smoothstep(alpha, .55, 1.35);
  const crook = lerp(r0 / max(S, .6), .42 * r0, smoothstep(alpha, .35, 1.30));
  const point = .10 + .16 * closing;
  // The free inside line, up to where it meets the other half.
  const inner = (a, bias, tau) => softMin(mean(a), max(0, a * T + bias), .012 * smoothstep(tau, 0, .03) + 1e-6);
  const bulge = a => .55 * max(0, mean(a) - max(0, a * T)) * smoothstep(a, 0, .07) * (1 - smoothstep(a, .115, reach - .03));
  const cap = beta => r0 * (1 + point * (1 - cos(PI * min(1, beta / max(alpha, 1e-4)))) / 2);
  let arc = 0;
  const table = [[0, 0]];
  for (let i = 1, x = 0, y = cap(0); i <= 24; i++) {
    const beta = alpha * i / 24, r = cap(beta), p = r * sin(beta), q = r * cos(beta);
    arc += hypot(p - x, q - y);
    x = p; y = q;
    table.push([arc, beta]);
  }
  function outer(tau) {
    const run = 1 - (1 - min(1, tau / (reach - .02))) ** 2;
    const d = tau - arc * (1 - run);
    if (d >= 0) return [d, -mean(d) - bulge(d)];
    let i = 1;
    while (i < 24 && table[i][0] < -d) i++;
    const [d0, b0] = table[i - 1], [d1, b1] = table[i];
    const beta = lerp(b0, b1, min(1, (-d - d0) / (d1 - d0))), r = cap(beta);
    return [-r * sin(beta), -r * cos(beta)];
  }
  return { sign, T, C, S, alpha, r0, crook, mean, inner, bulge, cap, outer };
}

const E = globalThis.process?.env ?? {};
export function solveSleeve(profile, o) { return solve(profile, { ...o, ...(E.TUNE ? JSON.parse(E.TUNE) : {}) }); }
function solve(profile, { half, cuff, length, roll = [0, 0], seed = 1, iterations = 60, stiff = .010, grip = .012, full = .36, seedsize = .0055 }) {
  const from = -(length - .035), n = round((cuff - from) / pitch), M = around;
  const step = (cuff - from) / n, rows = n + 1, count = rows * M;
  const P = new Float64Array(3 * count), N = new Float64Array(3 * count), W = new Float64Array(count).fill(1);
  const limbs = [halfArm(profile, -1, half, length), halfArm(profile, 1, half, cuff)];
  const { T, C, S } = limbs[1];
  // The sewn cuff stays round. Let it sink into the softer upper sleeve.
  let press = 0;
  for (let t = cuff - .05; t <= cuff; t += .01) press = max(press, C * radius(profile, t, PI / 2) + .003 - t * S);
  const wave = smoothstep(PI / 2 - half, .95, 1.32);
  const divide = (u, s) => -press * smoothstep(u, .055, .165)
    + .0042 * wave * sin(u / .0062 + 14 * s * seed) * smoothstep(u, .02, .05) * (1 - smoothstep(u, .11, .155));

  // Start with each section lying between the outside line and the crook.
  // Pattern-space buckles, a little irregular, decide where the slack goes.
  const slack = smoothstep(PI / 2 - half, .5, 1.3);
  for (let j = 0; j < rows; j++) {
    const t = from + j * step, limb = limbs[t > 0 ? 1 : 0], tau = abs(t), sg = limb.sign;
    const [ao, wo] = limb.outer(tau);
    const ai = tau + limb.crook * C * bell(tau / .062);
    const wi = tau < 1e-9 ? ai * T : limb.inner(ai, sg * press * smoothstep(ai, .055, .165) / C, tau);
    const R = limb.mean(tau), depth = hypot(ai - ao, wi - wo) / 2;
    const squash = min(1, depth / R), wide = sqrt(max(1, 2 - squash * squash));
    const turn = lerp(roll[0], roll[1], smoothstep(t, -.06, .06));
    const free = smoothstep(t, from, from + .07) * smoothstep(cuff - t, .045, .08);
    for (let i = 0; i < M; i++) {
      const q = 2 * PI * i / M + turn, r = radius(profile, t, 2 * PI * i / M);
      let z = r * sin(q) / R;
      const inside = smoothstep(z, -.65, .35), c = cos(q);
      if (z > 0 && z < 1) z += 1.75 * (1 - squash) * z * z * (1 - z);
      const f = (1 + z) / 2, a = lerp(ao, ai, f), w = lerp(wo, wi, f), k = 3 * (j * M + i);
      const lift = slack * free * inside * seedsize * (sin(t / .0051 + 2.2 * c * seed + .8 * sin(q)) + .5 * sin(t / .0083 - 1.7 * c + seed));
      const e = 1 + lift / r;
      P[k] = a * C + w * S;
      P[k + 1] = sg * (a * S - w * C);
      P[k + 2] = r * c * wide * e;
      if (t < from + .02 || t > cuff - .045) W[j * M + i] = 0;
    }
  }
  const start = P.slice();
  directions(P, N, rows);

  // Rest lengths come from the cut. The outside of the arm grows longer
  // than the sleeve, so spread that strain evenly from armhole to cuff.
  const ring = new Float64Array(count), warp = new Float64Array(M);
  for (let j = 0; j < rows; j++) for (let i = 0; i < M; i++) {
    const t = from + j * step, a = 2 * PI * i / M, b = 2 * PI * (i + 1) / M;
    const r = radius(profile, t, a), q = radius(profile, t, b);
    ring[j * M + i] = hypot(r * cos(a) - q * cos(b), r * sin(a) - q * sin(b));
  }
  for (let i = 0; i < M; i++) {
    let path = 0;
    for (let j = 1; j < rows; j++) {
      const a = 3 * (j * M + i), b = a - 3 * M;
      path += hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
    }
    warp[i] = step * max(1, .985 * path / (cuff - from));
  }
  // Independent batches, so the order of the points cannot twist the tube.
  const links = [];
  function batch(pick) {
    for (const odd of [0, 1]) for (let j = 0; j < rows; j++) for (let i = 0; i < M; i++) {
      const c = pick(j, i, odd);
      if (c && c[1] < count && W[c[0]] + W[c[1]]) links.push(c);
    }
  }
  const id = (j, i) => j * M + (i + M) % M;
  batch((j, i, odd) => i % 2 === odd && [id(j, i), id(j, i + 1), ring[id(j, i)], .9, .8]);
  const inside = i => smoothstep(sin(2 * PI * i / M), -.6, .4);
  const long = (j, i) => warp[i] * (1 + full * slack * inside(i) * bell((from + j * step) / .13));
  batch((j, i, odd) => j % 2 === odd && [id(j, i), id(j + 1, i), long(j, i), .9, .8]);
  batch((j, i, odd) => j % 2 === odd && [id(j, i), id(j + 1, i + 1), hypot(long(j, i), ring[id(j, i)]), .2, .1]);
  batch((j, i, odd) => j % 2 === odd && [id(j, i + 1), id(j + 1, i), hypot(long(j, i), ring[id(j, i)]), .2, .1]);
  // Opposite points four apart keep the section round.
  batch((j, i, odd) => floor(i / 4) % 2 === odd && [id(j, i), id(j, i + 4), 3.76 * ring[id(j, i)], .08, .12]);
  const A = Int32Array.from(links, c => 3 * c[0]), B = Int32Array.from(links, c => 3 * c[1]);
  const rest = Float64Array.from(links, c => c[2]);
  const pull = Float64Array.from(links, c => c[3]), push = Float64Array.from(links, c => c[4]);
  const wa = Float64Array.from(links, c => W[c[0]] / (W[c[0]] + W[c[1]]));
  function stretch() {
    for (let c = 0; c < rest.length; c++) {
      const i = A[c], j = B[c], L = rest[c];
      const x = P[i] - P[j], y = P[i + 1] - P[j + 1], z = P[i + 2] - P[j + 2];
      const d = sqrt(x * x + y * y + z * z) + 1e-9;
      const m = (d > L ? pull[c] : push[c]) * (L - d) / d, p = m * wa[c], q = m - p;
      P[i] += p * x; P[i + 1] += p * y; P[i + 2] += p * z;
      P[j] -= q * x; P[j + 1] -= q * y; P[j + 2] -= q * z;
    }
  }
  // Bending resists a change of curvature between neighbouring sections,
  // so slack gathers into broad rolls and never creases at one row.
  const D = new Float64Array(3 * count), O = 3 * M;
  function bend(k, side) {
    for (let e = O; e < D.length - O; e++) D[e] = P[e - O] - 2 * P[e] + P[e + O];
    for (let e = 2 * O; e < D.length - 2 * O; e++) {
      const m = W[floor(e / 3)];
      if (m) P[e] -= k * (D[e - O] - 2 * D[e] + D[e + O]);
    }
    for (let j = 0; j < rows; j++) {
      const o = j * O, wrap = v => (v + O) % O;
      for (let i = 0; i < O; i++) D[o + i] = P[o + wrap(i - 3)] - 2 * P[o + i] + P[o + wrap(i + 3)];
      if (W[j * M]) for (let i = 0; i < O; i++) P[o + i] -= side * (D[o + wrap(i - 3)] - 2 * D[o + i] + D[o + wrap(i + 3)]);
    }
  }
  function flesh(k, limb) {
    const sg = limb.sign, u = P[k], v = sg * P[k + 1], s = P[k + 2];
    const a = u * C + v * S, w = u * S - v * C;
    const R = .88 * limb.mean(max(0, a));
    let lo, hi, x = w, y = 0;
    if (a >= 0) {
      lo = -R - limb.bulge(a);
      hi = max(.25 * R, softMin(R, max(0, a * T) - .001, .01));
    } else {
      if (w > 0) return;
      const beta = atan2(-a, -w);
      lo = -.90 * limb.cap(min(beta, limb.alpha));
      hi = .25 * R;
      x = -hypot(a, w); y = 1;
    }
    const c = (lo + hi) / 2, h = (hi - lo) / 2, g = .97 * R * sqrt(max(1, 2 - (h / R) ** 2));
    const e = ((x - c) / h) ** 2 + (s / g) ** 2;
    if (e >= 1) return;
    const f = 1 / sqrt(max(e, .05)), out = c + (x - c) * f;
    let na = a, nw = out;
    if (y) { const m = out / x; na = a * m; nw = w * m; }
    P[k] = na * C + nw * S;
    P[k + 1] = sg * (na * S - nw * C);
    P[k + 2] = s * f;
  }
  function contact() {
    for (let j = 0; j < rows; j++) {
      const t = from + j * step, limb = limbs[t > 0 ? 1 : 0], tau = abs(t), clear = min(gap, .25 * tau);
      for (let i = 0; i < M; i++) {
        const k = 3 * (j * M + i);
        if (!W[j * M + i]) continue;
        flesh(k, limb);
        if (P[k] <= 0) continue;
        const d = limb.sign * (P[k + 1] - divide(P[k], P[k + 2]));
        if (d < clear) P[k + 1] += limb.sign * (clear - d);
      }
    }
  }
  for (let pass = 0; pass < iterations; pass++) {
    stretch();
    bend(stiff, .03);
    // Friction on the lining lets a roll swell but not travel.
    for (let e = 0; e < P.length; e++) if (W[floor(e / 3)]) P[e] += grip * (start[e] - P[e]);
    contact();
  }
  sharpen(P, rows);
  return { P, N, start, rows, step, from, limbs, divide };
}

// The cubic surface rounds off its control points. Move them out so it
// passes through the solved cloth and keeps the full height of a fold.
function sharpen(P, rows) {
  const O = 3 * around, D = new Float64Array(P.length);
  for (let e = 0; e < P.length; e++) {
    const j = floor(e / O), o = j * O, up = j + 1 < rows ? P[e + O] : 2 * P[e] - P[e - O], down = j ? P[e - O] : 2 * P[e] - P[e + O];
    D[e] = 4 * P[e] - up - down - P[o + (e - o + 3) % O] - P[o + (e - o + O - 3) % O];
  }
  for (let e = 0; e < P.length; e++) P[e] += D[e] / 6;
}

// Outward normals of the unfolded tube. Carry the thickness of the cloth
// and its trims along these, so padding never crosses in a tight fold.
function directions(P, N, rows) {
  const M = around;
  for (let j = 0; j < rows; j++) for (let i = 0; i < M; i++) {
    const at = (r, c) => 3 * (min(rows - 1, max(0, r)) * M + (c + M) % M);
    const a = at(j + 1, i), b = at(j - 1, i), c = at(j, i + 1), d = at(j, i - 1), k = at(j, i);
    const x = P[a] - P[b], y = P[a + 1] - P[b + 1], z = P[a + 2] - P[b + 2];
    const e = P[c] - P[d], f = P[c + 1] - P[d + 1], g = P[c + 2] - P[d + 2];
    const nx = f * z - g * y, ny = g * x - e * z, nz = e * y - f * x, l = hypot(nx, ny, nz) || 1;
    N[k] = nx / l; N[k + 1] = ny / l; N[k + 2] = nz / l;
  }
}
