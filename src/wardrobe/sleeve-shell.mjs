// Drape a long sleeve over the closing elbow. The sleeve is a tube of
// cloth sewn to the armhole and the cuff, and its shape depends only on
// the bend of the arm. Solve it once in the plane of the elbow, then hang
// both levels of detail and the sewn trims on the same surface.
//
// Local axes in metres, with the elbow joint at the origin. u runs along
// the bisector into the crook, v across it towards the forearm and s along
// the hinge. Material coordinates: t from the elbow towards the cuff and
// the angle q around the tube, 0 on the hinge and pi/2 inside the crook.
//
// All of it is one function that needs nothing from outside, because its source
// is what a worker is made of.
import { crewOf } from '../shared/crew.mjs';

function sleeveWork() {
  const { sin, cos, tan, sqrt, abs, min, max, hypot, atan2, exp, log, PI, round, floor, sign, tanh } = Math;
  const clamp = (v, low, high) => max(low, min(high, v)), lerp = (a, b, t) => (1 - t) * a + t * b;
  const smoothstep = (v, low, high) => { const x = v <= low ? 0 : v >= high ? 1 : (v - low) / (high - low); return x * x * (3 - 2 * x); };
  const bell = d => exp(-d * d);
  const softMin = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k / 4; };

  // Tables along a limb are read at span / cells.
  const span = .30, cells = 60;
  // Friction per pass, and how far a thread may lean away from the way it was
  // laid. Cloth that never overhangs cannot fold through itself.
  const grip = .012, lean = .67;

  // Radius of the cut round the arm, as a mean and two harmonics at
  // regular stations. This is all the solver has to know about a garment.
  function radius({ from, step, rows }, t, q) {
    const f = clamp((t - from) / step, 0, rows.length - 1.001), i = floor(f), w = f - i;
    const a = rows[i], b = rows[i + 1], at = j => lerp(a[j], b[j], w);
    return at(0) + at(1) * cos(q) + at(2) * sin(q) + at(3) * cos(2 * q) + at(4) * sin(2 * q);
  }

  // One half of the closed arm, mirrored about the bisector. a runs from
  // the joint along the limb, w from its axis towards the crook.
  function halfArm(profile, { point, taut, thick = 0, fill = 0, thin = 1, hug = 0 }, sign, half, reach) {
    const T = tan(half), alpha = PI / 2 - half, C = cos(half), S = sin(half);
    const measured = q => {
      const girth = Float64Array.from({ length: cells + 2 }, (_, i) => radius(profile, sign * i * span / cells, q));
      return t => {
        const f = min(cells, max(0, t * cells / span)), i = floor(f);
        return girth[i] + (f - i) * (girth[i + 1] - girth[i]);
      };
    };
    const mean = measured(PI / 4), flat = measured(PI), r0 = mean(0);
    const closing = smoothstep(alpha, .55, 1.35);
    // A wide sleeve hangs clear of the arm until the elbow draws its back tight.
    // A forearm is flat behind, and cloth that hugs it lies as flat there.
    const drawn = lerp(1, thin, smoothstep(alpha, .1, .8)), back = a => lerp(mean(a), min(mean(a), flat(a)), hug) * lerp(drawn, 1, smoothstep(a, .02, .16)), heel = back(0);
    const crook = lerp(r0 / max(S, .6), .42 * r0, smoothstep(alpha, .35, 1.30));
    // The free inside line, up to where it meets the other half.
    const inner = (a, bias, tau) => softMin(mean(a), max(0, a * T + bias), .012 * smoothstep(tau, 0, .03) + 1e-6);
    // What the crook presses away swells the back of the limb, more of it on
    // the soft upper arm. Thick cloth spreads that swelling round the elbow, and stands
    // off its point as filled quilting does, which rounds it off.
    const swollen = sign < 0 ? .84 : .55, spare = a => 1 - .7 * thick * (1 - smoothstep(a, .03, .09)), full = (.004 * (1 - taut) + .008 * thick + .016 * fill) * closing;
    const bulge = a => swollen * spare(a) * max(0, mean(a) - max(0, a * T)) * smoothstep(a, 0, .07) * (1 - smoothstep(a, .12, .205))
      + full * (1 - smoothstep(a, 0, .07));
    // Thin cloth runs straight from the back of the limb to the tip of the
    // elbow. Thick cloth rounds it off.
    const tip = heel * (1 + point * smoothstep(alpha, .25, 1.0)), chord = taut * smoothstep(alpha, .3, .8);
    const cap = beta => {
      const x = min(1, beta / max(alpha, 1e-4)), rise = (1 - cos(PI * x)) / 2;
      const arc = heel + rise * (tip - heel) + full * (1 - .6 * rise);
      const line = heel * tip * sin(alpha) / (heel * sin(beta) + tip * sin(alpha - beta) || 1);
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
      if (d >= 0) return [d, -back(d) - bulge(d)];
      let i = 1;
      while (i < 24 && table[i][0] < -d) i++;
      const [d0, b0] = table[i - 1], [d1, b1] = table[i];
      const beta = lerp(b0, b1, min(1, (-d - d0) / (d1 - d0))), r = cap(beta);
      return [-r * sin(beta), -r * cos(beta)];
    }
    // Filling holds the cloth out where plain cloth pulls straight.
    const core = .90 + .08 * fill - .06 * taut;
    return { sign, T, C, S, alpha, r0, crook, mean, back, inner, bulge, cap, core, outer };
  }

  // Where the two limbs of a closed arm meet, u above the middle of the crook,
  // for a cuff that sinks this far into the upper sleeve.
  const divide = (press, u) => u <= .02 ? 0 : -press * smoothstep(u, .055, .165);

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

  // One garment's sleeve, ready to solve at any bend. The threads and their
  // lengths come from the cut and never change. detail multiplies the threads
  // each way: 1 poses in milliseconds, 3 resolves every crease for a still.
  function sleeveShell(profile, { cuff, length, seed = 1, fabric, detail = 1 }) {
    const { stiff, swell, depth, slack, gap, sharp, taut, spread = 1 } = fabric;
    const M = 20 * round(3 * detail), O = 3 * M, from = -(length - .035), n = round((cuff - from) / (.0055 / detail));
    const step = (cuff - from) / n, rows = n + 1, count = rows * M, iterations = round(14 * detail);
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
    const pick = (type, get) => {
      const out = new type(links.length);
      links.forEach((c, i) => { out[i] = get(c); });
      return out;
    };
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
      // Start with each section lying between the outside line and the crook.
      const alpha = PI / 2 - half;
      const shut = smoothstep(alpha, .12, 1.0), deepFlex = smoothstep(alpha, .72, 1.04);
      for (let j = 0; j < rows; j++) {
        const t = from + j * step, limb = limbs[t > 0 ? 1 : 0], tau = abs(t), sg = limb.sign;
        const [ao, wo] = limb.outer(tau);
        const ai = tau + limb.crook * C * bell(tau / .062);
        const wi = tau < 1e-9 ? ai * T : limb.inner(ai, sg * press * smoothstep(ai, .055, .165) / C, tau);
        const R = limb.mean(tau), deep = hypot(ai - ao, wi - wo) / 2;
        const squash = min(1, deep / R), wide = lerp(1, sqrt(max(1, 2 - squash * squash)), spread);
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
        const q = 2 * PI * i / M + lerp(roll[0], roll[1], smoothstep(t, -.06, .06));
        const folds = pattern(t, q);
        const inner = smoothstep(sin(q), -.15, .75);
        const crook = (sharp < 0 ? 0 : .42) * inner * bell(t / .073) * folds;
        // The free cloth above compressed folds lifts in a wider, diagonal
        // buckle. It stops before the armhole and keeps the back taut.
        const lead = (t + .092 - .019 * seed * cos(q)) / .020;
        const buckle = (sharp < 0 ? 0 : .25) * inner * (bell(lead) - .55 * bell(lead - 1.45));
        const lift = shut * relief[o] * lerp(.12, 1, min(1, 1.3 * packed))
          * (folds + deepFlex * (crook + buckle * (.6 + .4 * taut)));
        P[k] += lift * N[k]; P[k + 1] += lift * N[k + 1]; P[k + 2] += lift * N[k + 2];
      }
      const start = P.slice();
      // The arm inside, as an ellipse at each station: its nearer and farther
      // edge from the axis, and half its width. Pressed flat it spreads.
      const sections = limbs.map(limb => {
        const lo = new Float64Array(cells + 2), hi = new Float64Array(cells + 2), wide = new Float64Array(cells + 2);
        for (let i = 0; i < cells + 2; i++) {
          const a = i * span / cells, R = .84 * limb.back(a);
          lo[i] = -(limb.core - .02) * limb.back(a) - .8 * limb.bulge(a);
          hi[i] = max(.25 * R, softMin(R, max(0, a * T + limb.sign * press * smoothstep(a, .055, .165) / C) - .001, .01));
          wide[i] = .97 * R * lerp(1, sqrt(max(1, 2 - ((hi[i] - lo[i]) / (2 * R)) ** 2)), spread);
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
            const d = limb.sign * (P[k + 1] - divide(press, P[k]));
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
      return { P: Float32Array.from(P), N: Float32Array.from(N), M, rows, step, from, C, S, T, press };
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

  // A cubic through the points of the shell, so that a fold keeps its full
  // height and cloth resting on cloth stays flat.
  function cubic(f, out) {
    const g = 1 - f;
    out[0] = -.5 * f * g * g;
    out[1] = 1 + f * f * (1.5 * f - 2.5);
    out[2] = 1 + g * g * (1.5 * g - 2.5);
    out[3] = -.5 * g * f * f;
  }

  // Numbers for each stitch: its place along the limb, round it and above the
  // averaged cloth, the turn it makes and its share of the chest, and then how far
  // folds of the cut flatten, how firmly it holds on to the shell and how it gives
  // way to the forearm.
  const site = 8;

  // How far one solved bend carries the stitches of a mesh from the skinned cut,
  // and how it turns their normals.
  // part: the vertices round the elbow as they were cut, against the joint, and
  // their share of the forearm. own names those of the stitches. axes: along each
  // limb, towards the crook and along the hinge.
  function drapeOver({ sites, own, cut, lit, share, faces, threads, slack, axes, mirrored, cuff, coarse }, { P, N, M, rows, from, step, C, S, T, press }, degrees) {
    const n = own.length, out = new Float32Array(6 * n), engaged = smoothstep(degrees, 5, 50);
    // Skin a point or a direction of the cut in the plane of the elbow.
    const posed = new Float64Array(cut.length), sums = new Float64Array(cut.length), moves = new Float64Array(cut.length);
    function skin(x, y, z, w, to, k) {
      let a = 0, b = 0, c = 0;
      for (let turn = 0; turn < 2; turn++) {
        const m = turn ? w : 1 - w, sg = turn ? 1 : -1, e = 9 * turn;
        if (!m) continue;
        const u = x * axes[e] + y * axes[e + 1] + z * axes[e + 2], v = x * axes[e + 3] + y * axes[e + 4] + z * axes[e + 5];
        a += m * (u * C + v * S); b += m * sg * (u * S - v * C); c += m * (x * axes[e + 6] + y * axes[e + 7] + z * axes[e + 8]);
      }
      to[k] = a; to[k + 1] = b; to[k + 2] = c;
    }
    function store(turn, u, v, s, k) {
      const e = 9 * turn, sg = turn ? 1 : -1, a = u * C + sg * v * S, c = u * S - sg * v * C;
      out[k] = a * axes[e] + c * axes[e + 3] + s * axes[e + 6]; out[k + 1] = a * axes[e + 1] + c * axes[e + 4] + s * axes[e + 7]; out[k + 2] = a * axes[e + 2] + c * axes[e + 5] + s * axes[e + 8];
    }
    for (let i = 0, k = 0; i < share.length; i++, k += 3) if (share[i] >= 0) skin(cut[k], cut[k + 1], cut[k + 2], share[i], posed, k);
    const row = new Float64Array(4), column = new Float64Array(4);
    for (let j = 0, o = 0; j < n; j++, o += site) {
      const k = 3 * own[j], t = sites[o], q = sites[o + 1], proud = sites[o + 2], flat = sites[o + 5], hold = sites[o + 6], give = sites[o + 7];
      const f = clamp((t - from) / step, 1, rows - 2), g = (q / (2 * PI) + 1) * M, j0 = min(rows - 3, floor(f)), i0 = floor(g);
      cubic(f - j0, row);
      cubic(g - i0, column);
      let u = 0, v = 0, s = 0, nx = 0, ny = 0, nz = 0;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const w = row[y] * column[x], e = 3 * ((j0 - 1 + y) * M + (i0 - 1 + x) % M);
        u += w * P[e]; v += w * P[e + 1]; s += w * P[e + 2];
        nx += w * N[e]; ny += w * N[e + 1]; nz += w * N[e + 2];
      }
      // Beyond either sewn edge the tube runs on straight.
      const sg = t > 0 ? 1 : -1, beyond = t - from - f * step, lift = proud * (1 - engaged * flat) / (hypot(nx, ny, nz) || 1);
      const held = engaged * hold, x = posed[k], y = posed[k + 1], z = posed[k + 2];
      u = lerp(x, u + lift * nx + sg * beyond * C, held);
      v = lerp(y, v + lift * ny + beyond * S, held);
      s = lerp(z, s + lift * nz, held);
      // Meet the other limb last. Where the drape is blended out the cloth
      // gives way over a depth, and keeps its order however far it is
      // pushed. It clears the round of the forearm, and only the wrist
      // past the end of the sleeve. The sewn cuff keeps its shape. The chords
      // of the coarse level need more room between the limbs.
      if (u > 0) {
        const soften = t > 0 ? 0 : (1 - hold) * smoothstep(u, .05, .12), soft = .025 * soften;
        const room = soften * (6 * s * s + smoothstep(u, cuff, cuff + .05) * max(0, u * T - .015));
        const gap = sg * (v - divide(press, u) - room), clear = min(coarse ? .0035 : .0018, .2 * abs(t));
        const away = soft > 1e-6 ? (gap + sqrt((gap - clear) ** 2 + 4 * soft * soft) + clear) / 2 : max(gap, clear);
        v += sg * (away - gap) * engaged * (t > 0 ? hold : give);
      }
      moves[k] = u - x; moves[k + 1] = v - y; moves[k + 2] = s - z;
    }
    // Towards the armhole the cloth hardly bends. Even out its moves there,
    // and a little in the crook, where a crease can be finer than the cut.
    for (let pass = 0; pass < 16; pass++) {
      sums.fill(0);
      for (let e = 0; e < threads.length; e += 2) {
        const a = threads[e], b = threads[e + 1];
        for (let c = 0; c < 3; c++) {
          sums[a + c] += moves[b + c];
          sums[b + c] += moves[a + c];
        }
      }
      for (let e = 0; e < slack.length; e += 3) {
        const k = slack[e], w = slack[e + 1], count = slack[e + 2];
        for (let c = 0; c < 3; c++) moves[k + c] += w * (sums[k + c] / count - moves[k + c]);
      }
    }
    // Under a hanging arm the chest stays as cut, and the arm need not
    // settle against it again.
    const still = 1 - smoothstep(degrees, 32, 60);
    for (let j = 0, o = 0; j < n; j++, o += site) {
      const k = 3 * own[j], move = 1 - still * smoothstep(sites[o + 4], 0, .3);
      for (let c = k; c < k + 3; c++) moves[c] *= move;
      store(sites[o] > 0 ? 1 : 0, moves[k], moves[k + 1], moves[k + 2], 6 * j);
      for (let c = k; c < k + 3; c++) posed[c] += moves[c];
    }
    sums.fill(0);
    for (let k = 0; k < faces.length; k += 3) {
      const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2];
      const ax = posed[a] - posed[b], ay = posed[a + 1] - posed[b + 1], az = posed[a + 2] - posed[b + 2];
      const cx = posed[c] - posed[b], cy = posed[c + 1] - posed[b + 1], cz = posed[c + 2] - posed[b + 2];
      const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
      sums[a] += x; sums[a + 1] += y; sums[a + 2] += z;
      sums[b] += x; sums[b + 1] += y; sums[b + 2] += z;
      sums[c] += x; sums[c + 1] += y; sums[c + 2] += z;
    }
    const to = new Float64Array(3);
    for (let j = 0, o = 0; j < n; j++, o += site) {
      const k = 3 * own[j], l = mirrored / (hypot(sums[k], sums[k + 1], sums[k + 2]) || 1);
      skin(lit[k], lit[k + 1], lit[k + 2], sites[o + 3], to, 0);
      const w = engaged * max(smoothstep(sites[o + 6], 0, .3), smoothstep(hypot(out[6 * j], out[6 * j + 1], out[6 * j + 2]), 0, .002));
      store(sites[o] > 0 ? 1 : 0, w * (l * sums[k] - to[0]), w * (l * sums[k + 1] - to[1]), w * (l * sums[k + 2] - to[2]), 6 * j + 3);
    }
    return out;
  }

  // Either piece of work in one go: the sleeve itself, or a mesh laid over it.
  function solve({ sleeve, part }) {
    if (part) return drapeOver(part.net, part.shell, part.degrees);
    return sleeveShell(sleeve.profile, sleeve.cut)(sleeve.half, sleeve.roll);
  }
  return { site, radius, divide, sleeveShell, drapeOver, solve };
}
export const { site, radius, divide, sleeveShell, drapeOver } = sleeveWork();
export const sleeveCrew = crewOf(sleeveWork);
