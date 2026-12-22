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
const { sin, cos, tan, sqrt, abs, min, max, hypot, atan2, exp, log, PI, round, floor } = Math;
const bell = d => exp(-d * d);
const softMin = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k / 4; };

// Tables along a limb are read at span / cells.
const span = .30, cells = 60;
// Friction per pass, and how far a thread may lean away from the way it was
// laid. Cloth that never overhangs cannot fold through itself.
const grip = .012, lean = .67;

// Radius of the cut round the arm, as a mean and two harmonics at
// regular stations. This is all the solver has to know about a garment.
export function radius({ from, step, rows }, t, q) {
  const f = MathUtils.clamp((t - from) / step, 0, rows.length - 1.001), i = floor(f), w = f - i;
  const a = rows[i], b = rows[i + 1], at = j => lerp(a[j], b[j], w);
  return at(0) + at(1) * cos(q) + at(2) * sin(q) + at(3) * cos(2 * q) + at(4) * sin(2 * q);
}

// One half of the closed arm, mirrored about the bisector. a runs from
// the joint along the limb, w from its axis towards the crook.
function halfArm(profile, { point, taut, fill = 0 }, sign, half, reach) {
  const T = tan(half), alpha = PI / 2 - half, C = cos(half), S = sin(half);
  const girth = Float64Array.from({ length: cells + 2 }, (_, i) => radius(profile, sign * i * span / cells, PI / 4));
  const mean = t => {
    const f = min(cells, max(0, t * cells / span)), i = floor(f);
    return girth[i] + (f - i) * (girth[i + 1] - girth[i]);
  };
  const r0 = mean(0);
  const closing = smoothstep(alpha, .55, 1.35);
  const crook = lerp(r0 / max(S, .6), .42 * r0, smoothstep(alpha, .35, 1.30));
  // The free inside line, up to where it meets the other half.
  const inner = (a, bias, tau) => softMin(mean(a), max(0, a * T + bias), .012 * smoothstep(tau, 0, .03) + 1e-6);
  // What the crook presses away swells the back of the limb, more of it on
  // the soft upper arm. Filled quilting is swollen up to its very point,
  // which rounds it off.
  const swollen = sign < 0 ? .84 : .55, full = (.004 * (1 - taut) + .016 * fill) * closing;
  const bulge = a => swollen * max(0, mean(a) - max(0, a * T)) * smoothstep(a, 0, .07) * (1 - smoothstep(a, .12, .205))
    + full * (1 - smoothstep(a, 0, .07));
  // Thin cloth runs straight from the back of the limb to the tip of the
  // elbow. Thick cloth rounds it off.
  const tip = r0 * (1 + point * smoothstep(alpha, .25, 1.0)), chord = taut * smoothstep(alpha, .3, .8);
  const cap = beta => {
    const x = min(1, beta / max(alpha, 1e-4)), rise = (1 - cos(PI * x)) / 2;
    const arc = r0 + rise * (tip - r0) + full * (1 - .6 * rise);
    const line = r0 * tip * sin(alpha) / (r0 * sin(beta) + tip * sin(alpha - beta) || 1);
    return lerp(arc, line, chord);
  };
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
  // Filling holds the cloth out where plain cloth pulls straight.
  const core = .90 + .08 * fill - .06 * taut;
  return { sign, T, C, S, alpha, r0, crook, mean, inner, bulge, cap, core, outer };
}

// The course of the folds before the cloth settles, fixed to its threads. A
// closing arm deepens the same folds, so they grow and never jump.
function foldPattern({ wave, grow, sharp, cross, wander, reach, round, fan, skew }, seed) {
  const profile = sharp < 0 ? x => 1 - 1.75 * abs(cos(PI * x)) ** 7
    : x => {
      const wavy = cos(2 * PI * x), crest = 1 - abs(sin(PI * x));
      return lerp(wavy, 2.2 * crest ** 1.4 - .75, sharp);
    };
  const noise = (t, p, n) => .5 * sin(47 * t + 1.7 * p + 2.1 * n * seed + n) + .5 * sin(-29 * t + 2.9 * p + 4.3 * n + seed);
  const turns = d => grow ? log(1 + grow * d / wave) / grow : d / wave;
  return (t, q) => {
    // p runs from the crook round either side to the back of the arm.
    const tau = abs(t), sg = sign(t), p = atan2(cos(q), sin(q)), away = abs(p);
    if (sharp < 0) return profile(t / wave + .5 + wander * .3 * noise(t, p, 1));
    const side = 1 - smoothstep(away, PI * (round - .22), PI * (round + .22));
    if (!side) return 0;
    const lead = .5 * tanh(p / .35) * seed * (.35 + .3 * sg), bent = wander * noise(t, p, 1);
    const at = (run, shift) => profile(turns(max(-.4 * wave, run - .010)) + shift);
    const run = tau / (1 + fan * away);
    const one = at(run + skew * away, lead + .45 * bent), other = at(run - skew * away, .5 - lead + .4 * wander * noise(t, p, 2));
    const height = 1 + .7 * wander * noise(t, p, 3);
    return side * exp(-tau / reach) * height * lerp(one, max(one, other), cross);
  };
}
const { sign, tanh } = Math;

// One garment's sleeve, ready to solve at any bend. The threads and their
// lengths come from the cut and never change. detail multiplies the threads
// each way: 1 poses in milliseconds, 3 resolves every crease for a still.
export function sleeveShell(profile, { cuff, length, seed = 1, fabric, detail = 1 }) {
  const { stiff, swell, depth, slack, gap } = fabric;
  const M = 20 * round(3 * detail), O = 3 * M, from = -(length - .035), n = round((cuff - from) / (.0055 / detail));
  const step = (cuff - from) / n, rows = n + 1, count = rows * M, iterations = round(22 * detail);
  const P = new Float64Array(3 * count), D = new Float64Array(3 * count);
  const pattern = foldPattern(fabric, seed), tight = stiff * detail ** 2;
  // The rows sewn to the armhole and the cuff stay where the arm puts them.
  const first = floor(.02 / step) + 1, last = rows - 1 - floor(.045 / step);
  const pinned = j => j < first || j > last;
  const cut = new Float64Array(count), ring = new Float64Array(count), relief = new Float64Array(count);
  for (let j = 0; j < rows; j++) for (let i = 0; i < M; i++) {
    const t = from + j * step, a = 2 * PI * i / M, b = 2 * PI * (i + 1) / M;
    const r = radius(profile, t, a), q = radius(profile, t, b);
    cut[j * M + i] = r;
    ring[j * M + i] = hypot(r * cos(a) - q * cos(b), r * sin(a) - q * sin(b));
    relief[j * M + i] = depth * smoothstep(t, from, from + .07) * smoothstep(cuff - t, .045, .08);
  }
  // Independent batches, so the order of the points cannot twist the tube.
  const links = [], id = (j, i) => j * M + (i + M) % M;
  function batch(pick) {
    for (const odd of [0, 1]) for (let j = 0; j < rows; j++) for (let i = 0; i < M; i++) {
      const c = pick(j, i, odd);
      if (c && c[1] < count && !(pinned(j) && pinned(floor(c[1] / M)))) links.push(c);
    }
  }
  // Each thread is held at the length along and across the cloth.
  batch((j, i, odd) => i % 2 === odd && [id(j, i), id(j, i + 1), i, 0, ring[id(j, i)], .9, .8]);
  batch((j, i, odd) => j % 2 === odd && [id(j, i), id(j + 1, i), i, 1, 0, .9, .8]);
  batch((j, i, odd) => j % 2 === odd && [id(j, i), id(j + 1, i + 1), i, 1, ring[id(j, i)], .2, .1]);
  batch((j, i, odd) => j % 2 === odd && [id(j, i + 1), id(j + 1, i), i, 1, ring[id(j, i)], .2, .1]);
  // Struts across a tenth of the section keep it round.
  const strut = M / 10;
  batch((j, i, odd) => floor(i / strut) % 2 === odd && [id(j, i), id(j, i + strut), i, 0, .94 * strut * ring[id(j, i)], .08, .12]);
  const pick = (type, get) => type.from(links, get);
  const A = pick(Int32Array, c => 3 * c[0]), B = pick(Int32Array, c => 3 * c[1]), strand = pick(Int32Array, c => c[2]);
  const along = pick(Float64Array, c => c[3]), across = pick(Float64Array, c => c[4]);
  const pull = pick(Float64Array, c => c[5]), push = pick(Float64Array, c => c[6]);
  const share = pick(Float64Array, c => pinned(floor(c[0] / M)) ? 0 : pinned(floor(c[1] / M)) ? 1 : .5);
  // Threads that must not turn back over themselves, as opposed to the
  // struts across the section.
  const threads = links.findIndex(c => c[5] === .08), way = new Float64Array(3 * threads);
  const rest = new Float64Array(links.length), warp = new Float64Array(M);

  function stretch() {
    for (let c = 0; c < rest.length; c++) {
      const i = A[c], j = B[c], L = rest[c];
      const x = P[i] - P[j], y = P[i + 1] - P[j + 1], z = P[i + 2] - P[j + 2];
      const d = sqrt(x * x + y * y + z * z) + 1e-9;
      const m = (d > L ? pull[c] : push[c]) * (L - d) / d, p = m * share[c], q = m - p;
      P[i] += p * x; P[i + 1] += p * y; P[i + 2] += p * z;
      P[j] -= q * x; P[j + 1] -= q * y; P[j + 2] -= q * z;
    }
  }
  // Keep some of each thread running the way it was laid.
  function unfold() {
    for (let c = 0, w = 0; c < threads; c++, w += 3) {
      const i = A[c], j = B[c], x = way[w], y = way[w + 1], z = way[w + 2];
      const d = (P[j] - P[i]) * x + (P[j + 1] - P[i + 1]) * y + (P[j + 2] - P[i + 2]) * z - lean;
      if (d >= 0) continue;
      const s = 1 / (x * x + y * y + z * z), p = d * s * share[c], q = d * s - p;
      P[i] += p * x; P[i + 1] += p * y; P[i + 2] += p * z;
      P[j] -= q * x; P[j + 1] -= q * y; P[j + 2] -= q * z;
    }
  }
  // Bending resists a change of curvature between neighbouring sections,
  // so slack gathers into broad rolls and never creases at one row.
  function bend(side) {
    for (let e = (first - 1) * O; e < (last + 2) * O; e++) D[e] = P[e - O] - 2 * P[e] + P[e + O];
    for (let e = first * O; e < (last + 1) * O; e++) P[e] -= tight * (D[e - O] - 2 * D[e] + D[e + O]);
    for (let o = first * O; o < (last + 1) * O; o += O) {
      for (let i = 0; i < O; i++) D[o + i] = P[o + (i < 3 ? i + O - 3 : i - 3)] - 2 * P[o + i] + P[o + (i + 3 < O ? i + 3 : i + 3 - O)];
      for (let i = 0; i < O; i++) {
        P[o + i] -= side * (D[o + (i < 3 ? i + O - 3 : i - 3)] - 2 * D[o + i] + D[o + (i + 3 < O ? i + 3 : i + 3 - O)]);
      }
    }
  }

  // half is half the angle left between the limbs. roll turns the cut
  // about each bone relative to the hinge.
  return function solve(half, roll = [0, 0]) {
    const limbs = [halfArm(profile, fabric, -1, half, length), halfArm(profile, fabric, 1, half, cuff)], { C, S, T } = limbs[1];
    // The sewn cuff stays round. Let it sink into the softer upper sleeve.
    let press = 0;
    for (let t = cuff - .05; t <= cuff; t += .01) press = max(press, C * radius(profile, t, PI / 2) + .003 - t * S);
    const divide = u => u <= .02 ? 0 : -press * smoothstep(u, .055, .165);
    // Start with each section lying between the outside line and the crook.
    const shut = smoothstep(PI / 2 - half, .12, 1.0);
    for (let j = 0; j < rows; j++) {
      const t = from + j * step, limb = limbs[t > 0 ? 1 : 0], tau = abs(t), sg = limb.sign;
      const [ao, wo] = limb.outer(tau);
      const ai = tau + limb.crook * C * bell(tau / .062);
      const wi = tau < 1e-9 ? ai * T : limb.inner(ai, sg * press * smoothstep(ai, .055, .165) / C, tau);
      const R = limb.mean(tau), deep = hypot(ai - ao, wi - wo) / 2;
      const squash = min(1, deep / R), wide = sqrt(max(1, 2 - squash * squash));
      const turn = lerp(roll[0], roll[1], smoothstep(t, -.06, .06));
      for (let i = 0; i < M; i++) {
        const q = 2 * PI * i / M + turn, r = cut[j * M + i];
        let z = r * sin(q) / R;
        const c = cos(q);
        if (z > 0 && z < 1) z += 1.75 * (1 - squash) * z * z * (1 - z);
        const f = (1 + z) / 2, a = lerp(ao, ai, f), w = lerp(wo, wi, f), k = 3 * (j * M + i);
        P[k] = a * C + w * S;
        P[k + 1] = sg * (a * S - w * C);
        P[k + 2] = r * c * wide;
      }
    }
    const N = directions(P, rows, M);
    // Scaled so that a thread as laid measures 1.
    for (let c = 0; c < threads; c++) {
      const i = A[c], j = B[c], x = P[j] - P[i], y = P[j + 1] - P[i + 1], z = P[j + 2] - P[i + 2], l = 1 / (x * x + y * y + z * z);
      way[3 * c] = x * l; way[3 * c + 1] = y * l; way[3 * c + 2] = z * l;
    }
    // The outside of the arm grows longer than the sleeve, so spread that
    // strain evenly from armhole to cuff. The inside has cloth to spare.
    for (let i = 0; i < M; i++) {
      let path = 0;
      for (let a = O + 3 * i; a < P.length; a += O) path += hypot(P[a] - P[a - O], P[a + 1] - P[a - O + 1], P[a + 2] - P[a - O + 2]);
      warp[i] = step * max(1 + slack * shut * smoothstep(sin(2 * PI * i / M + roll[0]), -.6, .2), .985 * path / (cuff - from));
    }
    for (let c = 0; c < rest.length; c++) {
      const l = along[c] * warp[strand[c]], i = A[c], j = B[c];
      rest[c] = sqrt(l * l + across[c] * across[c]);
      if (l) rest[c] = min(rest[c], (1 + swell) * hypot(P[i] - P[j], P[i + 1] - P[j + 1], P[i + 2] - P[j + 2]));
    }
    const laid = P.slice(), way0 = (k, c) => laid[k + O + c] - laid[k + c];
    for (let j = first; j <= last; j++) for (let i = 0; i < M; i++) {
      const o = j * M + i, k = 3 * o, t = from + j * step;
      // Folds pressed together in the crook have less room to stand.
      const packed = o + M < count ? hypot(way0(k, 0), way0(k, 1), way0(k, 2)) / step : 1;
      const lift = shut * relief[o] * lerp(.12, 1, min(1, 1.3 * packed)) * pattern(t, 2 * PI * i / M + lerp(roll[0], roll[1], smoothstep(t, -.06, .06)));
      P[k] += lift * N[k]; P[k + 1] += lift * N[k + 1]; P[k + 2] += lift * N[k + 2];
    }
    const start = P.slice();
    // The arm inside, as an ellipse at each station: its nearer and farther
    // edge from the axis, and half its width. Pressed flat it spreads.
    const sections = limbs.map(limb => {
      const lo = new Float64Array(cells + 2), hi = new Float64Array(cells + 2), wide = new Float64Array(cells + 2);
      for (let i = 0; i < cells + 2; i++) {
        const a = i * span / cells, R = .84 * limb.mean(a);
        lo[i] = -(limb.core - .02) * limb.mean(a) - .8 * limb.bulge(a);
        hi[i] = max(.25 * R, softMin(R, max(0, a * T + limb.sign * press * smoothstep(a, .055, .165) / C) - .001, .01));
        wide[i] = .97 * R * sqrt(max(1, 2 - ((hi[i] - lo[i]) / (2 * R)) ** 2));
      }
      return { lo, hi, wide };
    });
    function flesh(k, limb, { lo, hi, wide }) {
      const sg = limb.sign, u = P[k], v = sg * P[k + 1], s = P[k + 2];
      const a = u * C + v * S, w = u * S - v * C;
      const f = min(cells, max(0, a * cells / span)), i = floor(f), m = f - i;
      let near = lo[i] + m * (lo[i + 1] - lo[i]), x = w;
      const far = hi[i] + m * (hi[i + 1] - hi[i]), g = wide[i] + m * (wide[i + 1] - wide[i]);
      if (a < 0) {
        // Round the point of the elbow the section turns with the cloth.
        if (w > 0) return;
        near = -limb.core * limb.cap(min(atan2(-a, -w), limb.alpha));
        x = -sqrt(a * a + w * w);
      }
      const c = (near + far) / 2, h = (far - near) / 2, e = ((x - c) / h) ** 2 + (s / g) ** 2;
      if (e >= 1) return;
      const out = 1 / sqrt(max(e, .05)), y = c + (x - c) * out;
      const na = a < 0 ? a * y / x : a, nw = a < 0 ? w * y / x : y;
      P[k] = na * C + nw * S;
      P[k + 1] = sg * (na * S - nw * C);
      P[k + 2] = s * out;
    }
    function contact() {
      for (let j = first; j <= last; j++) {
        const t = from + j * step, limb = limbs[t > 0 ? 1 : 0], section = sections[t > 0 ? 1 : 0], clear = min(gap, .25 * abs(t));
        for (let k = j * O; k < (j + 1) * O; k += 3) {
          flesh(k, limb, section);
          if (P[k] <= 0) continue;
          const d = limb.sign * (P[k + 1] - divide(P[k]));
          if (d < clear) P[k + 1] += limb.sign * (clear - d);
        }
      }
    }
    for (let pass = 0; pass < iterations; pass++) {
      stretch();
      bend(.03);
      // Friction on the lining lets a roll swell but not travel.
      for (let e = first * O; e < (last + 1) * O; e++) P[e] += grip * (start[e] - P[e]);
      unfold();
      contact();
    }
    return { P: Float32Array.from(P), N: Float32Array.from(N), M, rows, step, from, limbs, divide };
  };
}

// Outward normals of the unfolded tube. Carry the thickness of the cloth
// and its trims along these, so padding never crosses in a tight fold.
function directions(P, rows, M) {
  const N = new Float64Array(P.length);
  for (let j = 0; j < rows; j++) for (let i = 0; i < M; i++) {
    const at = (r, c) => 3 * (min(rows - 1, max(0, r)) * M + (c + M) % M);
    const a = at(j + 1, i), b = at(j - 1, i), c = at(j, i + 1), d = at(j, i - 1), k = at(j, i);
    const x = P[a] - P[b], y = P[a + 1] - P[b + 1], z = P[a + 2] - P[b + 2];
    const e = P[c] - P[d], f = P[c + 1] - P[d + 1], g = P[c + 2] - P[d + 2];
    const nx = f * z - g * y, ny = g * x - e * z, nz = e * y - f * x, l = hypot(nx, ny, nz) || 1;
    N[k] = nx / l; N[k + 1] = ny / l; N[k + 2] = nz / l;
  }
  return N;
}
