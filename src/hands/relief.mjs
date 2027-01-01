// Creases, knuckle folds, tendons and pad ridges. They are described on the
// hand itself, in millimetres from its joints, and drawn once per base into a
// small map over the hand's part of the skin texture. The folds are stored
// apart from the steady relief, so that a shader can deepen the creases of the
// palm and smooth the knuckles as the joints bend.
import { BufferAttribute, DataTexture, DataUtils, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, UnsignedByteType, Vector3, Vector4 } from 'three';
import { DIGITS } from '../shared/hand-model.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { shareGeometry, releaseShared } from '../geometry.mjs';
import { fittedPositions } from '../garment.mjs';
import { ATTRIBUTES, handReader, skinFields } from '../skin/fields.mjs';
import { createHandOcclusion } from './occlusion.mjs';
import { handJoints, handSurface, nailBeds } from './landmarks.mjs';
import { outline } from './nails.mjs';
import { edit, reshade } from '../shared/shader-edit.mjs';

const { max, min, abs, exp, sin, cos, hypot, floor, sqrt } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Millimetres of one unit of the map. Half floats, because the steps of a byte
// show as terraces on skin that fills the picture.
export const RELIEF_SPAN = 2;

// How far along the skin a place on the round of a fingertip lies, given how far
// out it is and how much the skin faces that way. Ridges drawn by the straight
// distance spread out over the end of the finger.
const around = (out, facing) => out + 7 * (Math.asin(max(-1, min(1, facing))) - facing);

function hash(i, j) {
  const s = sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - floor(s);
}
// A map asks for the same few thousand whole places again and again.
const WHOLE = 256, known = new Float64Array(4 * WHOLE * WHOLE).fill(-1);
function whole(i, j) {
  if (i < -WHOLE || i >= WHOLE || j < -WHOLE || j >= WHOLE) return hash(i, j);
  const at = 2 * WHOLE * (j + WHOLE) + i + WHOLE;
  return known[at] < 0 ? known[at] = hash(i, j) : known[at];
}
function noise(x, y) {
  const i = floor(x), j = floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  return (whole(i, j) * (1 - u) + whole(i + 1, j) * u) * (1 - v) + (whole(i, j + 1) * (1 - u) + whole(i + 1, j + 1) * u) * v;
}

// The furrows between the small cells of the skin: 1 along their edges, 0 inside.
function cells(x, y) {
  const i = floor(x), j = floor(y);
  let first = 9, second = 9;
  for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
    const h = whole(a, b), dx = a + .15 + .7 * h - x, dy = b + .15 + .7 * (61.7 * h % 1) - y, d = sqrt(dx * dx + dy * dy);
    if (d < first) {
      second = first;
      first = d;
    } else if (d < second) second = d;
  }
  return smooth(.42, 0, second - first);
}

// Distance to a smooth curve through the given points, and the way along it.
function curve(knots) {
  const points = [], at = i => knots[max(0, min(knots.length - 1, i))];
  for (let i = 0; i + 1 < knots.length; i++) for (let k = 0; k < 8; k++) {
    const t = k / 8, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    points.push([0, 1].map(j => .5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3)));
  }
  points.push(at(knots.length - 1));
  const n = points.length - 1, xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const box = [min(...xs) - 4, max(...xs) + 4, min(...ys) - 4, max(...ys) + 4];
  return (x, y) => {
    if (x < box[0] || x > box[1] || y < box[2] || y > box[3]) return null;
    let best = 16, along = 0;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = points[i], dx = points[i + 1][0] - ax, dy = points[i + 1][1] - ay;
      const t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
      const d = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
      if (d < best) {
        best = d;
        along = (i + t) / n;
      }
    }
    return best < 16 ? [sqrt(best), along] : null;
  };
}

// A furrow with slightly raised lips.
const furrow = (d, width) => exp(-((d / width) ** 2)) - .12 * exp(-((d / (2.6 * width)) ** 2));

// The lines of the palm as [across, along] from the wrist joint, tied to the
// knuckles. Each fades towards its ends, over the given shares of its length.
function palmLines(model, joints) {
  const flat = v => [v.dot(model.palm.radial), v.dot(model.palm.along)];
  const [I, M, R, P] = DIGITS.slice(1).map(d => flat(joints[d][0].p));
  const line = (depth, width, ends, ...knots) => ({ depth, width, ends, near: curve(knots) });
  return [
    // Heart, head and thumb line, each with the strands it splits into.
    line(.62, .95, [.05, .4], [P[0] - 15, P[1] - 11], [P[0] - 3, P[1] - 8], [R[0], R[1] - 4], [M[0] - 3, M[1] + 1], [.5 * (M[0] + I[0]), M[1] + 13]),
    line(.26, .7, [.3, .5], [M[0] - 7, M[1] - 1], [M[0] + 3, M[1] + 1], [I[0] - 2, I[1] + 1]),
    line(.18, .6, [.3, .5], [P[0] - 13, P[1] - 7], [P[0] - 1, P[1] - 5], [R[0] - 1, R[1] + 1]),
    line(.58, .9, [.16, .5], [I[0] + 14, I[1] - 13], [I[0] + 1, I[1] - 17], [M[0], M[1] - 22], [R[0], R[1] - 29], [P[0] - 1, P[1] - 38]),
    line(.2, .6, [.3, .5], [M[0] - 6, M[1] - 25], [R[0] - 2, R[1] - 33], [R[0] - 8, R[1] - 44]),
    line(.62, 1, [.2, .4], [I[0] + 14, I[1] - 14], [I[0] + 2, I[1] - 22], [M[0] + 8, 52], [M[0] + 3, 36], [M[0] + 4, 20], [M[0] + 9, 8]),
    line(.2, .7, [.3, .5], [M[0] + 5, 46], [M[0] - 2, 34], [M[0] - 4, 18]),
    // Lines that not everyone has as clearly.
    line(.16, .65, [.4, .4], [M[0] - 5, 18], [M[0] - 6, 40], [M[0] - 4, 62], [M[0] - 1, 80]),
    line(.13, .55, [.4, .4], [P[0] + 1, 22], [R[0] - 3, 40], [R[0] + 3, 52]),
    line(.1, .5, [.4, .4], [M[0] + 13, 66], [M[0] + 5, 58], [M[0] + 1, 47]),
    line(.1, .5, [.4, .4], [P[0] - 12, P[1] - 19], [P[0] - 4, P[1] - 18], [R[0] - 3, R[1] - 15]),
    line(.09, .5, [.4, .4], [I[0] + 9, 44], [I[0] - 1, 41], [M[0] + 8, 43]),
    line(.09, .5, [.4, .4], [I[0] + 11, 34], [I[0] + 1, 30], [M[0] + 9, 31]),
    // Short lines over the outer cushion, where the hand folds towards the little finger.
    line(.15, .55, [.3, .5], [P[0] - 13, P[1] - 27], [P[0] - 5, P[1] - 30], [P[0] + 5, P[1] - 37]),
    line(.12, .5, [.3, .5], [P[0] - 12, P[1] - 36], [P[0] - 3, P[1] - 41], [P[0] + 4, P[1] - 50]),
    line(.11, .5, [.4, .4], [P[0] - 9, P[1] - 46], [P[0] - 2, P[1] - 52], [P[0] + 2, P[1] - 60]),
    line(.13, .6, [.4, .5], [R[0] - 2, R[1] - 40], [P[0] + 6, P[1] - 44], [P[0] - 2, P[1] - 58]),
    line(.34, .8, [.25, .25], [-27, 1], [-10, -1.5], [8, -1.5], [27, 2]),
    line(.2, .7, [.3, .3], [-26, -7], [-8, -8.5], [10, -8], [25, -6]),
  ];
}

// Folds, steady relief, darkness and redness at one place of the hand.
function sampler(surface) {
  const { model } = surface, joints = handJoints(model), beds = nailBeds(surface), outlines = beds.map(outline), lines = palmLines(model, joints);
  const { along, radial, normal } = model.palm, p = new Vector3(), n = new Vector3(), q = new Vector3();
  const chains = DIGITS.map(d => joints[d]);
  // The numbers that make each fold unlike the others.
  const numbers = [], own = (fold, make) => numbers[fold] ??= Array.from({ length: 11 }, (_, k) => make(k));
  const cords = DIGITS.slice(1).map(d => {
    const k = joints[d][0].p, r = k.dot(radial), a = k.dot(along);
    return curve([[r * .34 + 1, 14], [r * .62, .55 * a], [r, a - 3], [r, a + 7]]);
  });
  return (px, py, pz, nx, ny, nz, fine, out) => {
    p.set(px, py, pz);
    n.set(nx, ny, nz).normalize();
    const r = p.dot(radial), a = p.dot(along);
    let fold = 0, steady = 0, dark = 0, red = 0, best = Infinity, beside = Infinity, digit = 1, bone = 0, t = 0;
    for (let d = 0; d < 5; d++) for (let k = 0; k < 3; k++) {
      const j = chains[d][k], s = q.copy(p).sub(j.p).dot(j.next), c = max(0, min(j.length, s));
      const away = q.addScaledVector(j.next, -c).lengthSq();
      if (d !== digit) beside = min(beside, away);
      if (away < best) {
        if (d !== digit) beside = best;
        best = away;
        digit = d;
        bone = k;
        t = s;
      }
    }
    const chain = chains[digit], reach = digit ? smooth(8, 16, a - chain[0].p.dot(along)) : smooth(4, 12, q.copy(p).sub(chain[1].p).dot(chain[1].along) + 10);
    const palmar = smooth(-.05, .45, n.dot(normal)), dorsal = smooth(.05, .5, -n.dot(normal));

    if (reach > 0) for (const k of digit ? [0, 1, 2] : [1, 2]) {
      const j = chain[k];
      q.copy(p).sub(j.p);
      const s = q.dot(j.along), c = q.dot(j.across), up = n.dot(j.pad), seed = 7.3 * digit + 3.1 * k;
      if (k === 0) {
        // The fold where the finger leaves the palm. It runs out in the web,
        // halfway to the next finger.
        const at = .5 * j.length + .012 * c * c + .9 * (noise(.35 * c, seed) - .5), g = smooth(-.15, .5, up) * smooth(0, 3, Math.sqrt(beside) - Math.sqrt(best));
        if (abs(s - at) < 9) {
          const h = own(digit, j => hash(seed, 5.7 * j)), lean = .1 * (h[1] - .5) * c;
          const f = (.34 + .2 * h[2]) * furrow(s - at + 1.3 + lean, .7) + (.08 + .3 * h[3]) * furrow(s - at - 1 - h[4] + 2 * lean, .6);
          fold -= .75 * f * g;
          dark += .5 * f * g;
        }
        continue;
      }
      if (abs(s) > 14) continue;
      const inside = smooth(-.2, .45, up), outside = smooth(.05, .55, -up), wave = 1.1 * (noise(.4 * c, seed) - .5);
      if (inside > 0) {
        // Every finger folds in its own way: one line or two, wide or close,
        // that slant, run together or stop short of the side.
        const h = own(10 + 3 * digit + k, j => hash(seed + 1.9, 3.3 * j)), lean = .16 * (h[1] - .5) * c, half = 5 + 4 * h[2], off = 5 * (h[3] - .5);
        const part = (depth, at, width, i) => depth * (.55 + .8 * noise(.35 * c + 13 * i, seed + i)) * furrow(s + at + wave * (1 - .5 * i) + lean * (1 - 1.4 * i) - (.008 + .01 * h[4]) * c * c, width);
        const short = 1 - smooth(.6, 1.2, abs(c - off) / half);
        const f = k === 1 && digit ? part(.5 + .12 * h[5], 1 + h[6], .7, 0) + part(.14 + .34 * h[7], -.8 - 1.5 * h[8], .6, 1) * (h[9] > .5 ? short : 1) + part(.14, 3.6 + h[10], .5, 2) * short
          : part(.44 + .12 * h[5], .2 + .8 * h[6], .65, 0) + part(.08 + .2 * h[7], -2 - 1.2 * h[8], .5, 1) * short + part(.13, 3 + h[10], .5, 2) * short;
        // At the base of the thumb they run out where the cushion of the palm begins.
        const g = digit || k > 1 ? inside : .6 * inside * (1 - smooth(5, 10, abs(c)));
        fold -= .6 * f * g;
        dark += .5 * f * g;
      }
      if (outside > 0) {
        // Loose skin over the back of the joint gathers in ovals round the
        // knuckle. No two folds are alike: each has its own reach, slant and depth.
        const main = k === 1, wide = main ? 7 : 5, folds = main ? 6 : 4;
        let f = 0;
        for (let i = 0; i < folds; i++) {
          const h = own(100 + 10 * (3 * digit + k) + i, j => hash(3.7 * i + j, seed + 11 * j)), place = i - .5 * (folds - 1) + .7 * (h[1] - .5);
          const mid = 5 * (h[2] - .5), half = wide * (.45 + .6 * h[3]), x = (c - mid) / half;
          if (abs(x) > 1.4) continue;
          const at = place * (main ? 1.9 : 1.5) * (1 - .3 * (c / wide) ** 2) + .16 * (h[4] - .5) * c + 1.5 * (noise(.4 * c + 9 * i, seed) - .5);
          const width = (main ? .62 : .5) * (.7 + .7 * noise(.5 * c + 5 * i, seed + 3));
          f += (.35 + .8 * h[5]) * (.45 + .9 * noise(.45 * c, seed + 7 * i)) * exp(-(x ** 4)) * exp(-((place / (.55 * folds)) ** 2)) * furrow(s - at, width);
        }
        f *= outside * (main ? .34 : .2);
        // The skin itself is creased across, much finer than the folds.
        f += .05 * outside * exp(-((c / (1.3 * wide)) ** 4) - (s / 9) ** 2) * smooth(.12, 0, abs(noise(.35 * c + 20, 1.5 * s + seed) - .5));
        fold -= f;
        dark += .5 * f;
        red += (main ? .5 : .35) * outside * exp(-((s / 7) ** 2) - (c / 8) ** 2);
      }
    }

    // Lines of the palm.
    if (palmar > 0 && a < 112) lines.forEach(({ depth, width, ends, near }, i) => {
      const hit = near(r + 1.1 * (noise(.14 * a, 3.7 + i) - .5) + .5 * (noise(.5 * a, 1.9 + i) - .5), a + 1.4 * (noise(.16 * r, 8.1 + i) - .5) + .5 * (noise(.55 * r, 5.3 + i) - .5));
      if (!hit) return;
      // Deep and narrow in places, shallow and wide in others.
      const way = .5 * (r + a) + 9 * i, press = .6 + .7 * noise(.13 * way, i + .5), w = width * (.65 + .8 * noise(.17 * way + 7, i + 2.5));
      const f = depth * press * (.72 * furrow(hit[0], w) + .28 * exp(-((hit[0] / (3 * w)) ** 2))) * smooth(0, ends[0], hit[1]) * smooth(0, ends[1], 1 - hit[1]) * palmar;
      fold -= .75 * f;
      dark += .6 * f;
    });

    if (dorsal > 0) for (const [i, cord] of cords.entries()) {
      // Each cord runs up onto its knuckle and widens there.
      const hit = cord(r, a), wide = hit && 2 + 1.1 * smooth(.6, 1, hit[1]) + .5 * noise(4 * hit[1], i);
      if (hit) steady += (.4 + .16 * whole(i, 2)) * (.75 + .5 * noise(5 * hit[1], i + 4)) * exp(-((hit[0] / wide) ** 2)) * smooth(0, .5, hit[1]) * smooth(0, .3, 1 - hit[1]) * dorsal;
    }
    // The heads of the bones behind the fingers stand up a little even in a flat
    // hand, under skin that lies in shallow wrinkles.
    if (dorsal > 0) for (let d = 1; d < 5; d++) {
      const j = chains[d][0], s = q.copy(p).sub(j.p).dot(j.along) - 1, c = q.dot(j.across), size = d === 4 ? .85 : 1, off = hypot(s / 8.5, c / 7) / size;
      if (off > 2.2) continue;
      steady += (.8 + .3 * whole(d, 4)) * dorsal * (exp(-(off ** 2)) - .45 * exp(-(((off - 1.35) / .5) ** 2)));
      let f = 0;
      for (let i = 0; i < 6; i++) {
        const h = own(300 + 10 * d + i, k => hash(5.3 * i + k, 17 + d)), mid = 4 * (h[1] - .5), half = size * (5 + 4 * h[2]), x = (c - mid) / half;
        if (abs(x) > 1.4) continue;
        const at = (i - 2.5 + .8 * (h[3] - .5)) * 2.3 * (1 - .25 * (c / 8) ** 2) + .25 * (h[4] - .5) * c + 1.8 * (noise(.35 * c + 7 * i, 31 + d) - .5);
        f += (.4 + .8 * h[5]) * (.3 + noise(.4 * c, 3 * i + d)) * exp(-(x ** 4)) * furrow(s - at, .5 + .35 * h[6]);
      }
      fold -= .13 * dorsal * f * exp(-(off ** 2));
      dark += .05 * dorsal * f * exp(-(off ** 2));
    }
    const back = dorsal * (1 - reach);
    if (back > 0) {
      for (const chainOf of chains.slice(1)) red += .4 * back * exp(-(q.copy(p).sub(chainOf[0].p).addScaledVector(normal, -q.dot(normal)).lengthSq() / 60));
    }
    // The back is divided into small cells, drawn out across the fingers, and
    // the palm has fine slits along the hand.
    if (dorsal > 0) {
      const j = chain[bone], c = q.copy(p).sub(j.p).dot(j.across), wave = .8 * noise(.3 * r, .3 * a);
      const net = (reach < 1 ? (1 - reach) * cells(.72 * r + wave, .95 * a) : 0) + (reach > 0 ? reach * cells(.36 * c + wave, 1.05 * t) : 0);
      steady -= .028 * dorsal * smooth(-4, 24, a) * (.4 + 1.2 * noise(.2 * r + 5, .2 * a)) * net;
    }
    if (palmar > 0) steady -= .03 * palmar * smooth(.07, 0, abs(noise(.9 * r + 11, .13 * a) - .5)) * noise(.3 * r, .2 * a + 7);
    // Between the lines the palm is a mesh of fine creases, and its colour is uneven.
    if (palmar > 0) {
      steady -= .016 * palmar * (.3 + 1.2 * noise(.15 * r + 3, .15 * a)) * cells(.62 * r + .5 * noise(.4 * r, .4 * a), .42 * a + .2 * r);
      red += .5 * palmar * smooth(.45, .75, noise(.13 * r + 17, .13 * a + 5));
    }

    // Pads, and the ridges on them.
    const last = chain[2];
    q.copy(p).sub(last.p);
    const y = q.dot(last.next), x = q.dot(last.across), up = n.dot(last.pad);
    if (bone === 2 && up > -.2) {
      red += .5 * smooth(0, .6, up) * smooth(4, 14, y);
      if (fine) {
        const cy = beds[digit].tip * .55, a = around(x, n.dot(last.across)), b = around(y, n.dot(last.next));
        const whorl = hypot(a * 1.15, (b - cy) * (b < cy ? .62 : 1)) + .5 * noise(.35 * a + 5 * digit, .35 * b);
        steady += .035 * sin(2 * Math.PI * whorl / .5) * smooth(0, .4, up) * smooth(3, 7, y);
      }
    }
    // The thin skin round the nail. seatNails gives it its shape.
    const bed = beds[digit];
    q.copy(p).sub(bed.joint.p);
    const v = q.dot(bed.y), side = n.dot(bed.z);
    if (side > 0 && v > bed.base - 6) {
      const d = max(0, outlines[digit](q.dot(bed.x), v)), rim = side * (1 - smooth(bed.edge - 2, bed.edge + 1, v));
      dark += .16 * rim * exp(-((d / .4) ** 2));
      red += .3 * rim * exp(-(((d - .8) / 1.6) ** 2));
      // No creases on the thin skin that hugs the plate.
      const calm = 1 - rim * exp(-((d / 1.8) ** 4));
      steady *= calm;
      fold *= calm;
    }
    out[0] = fold;
    out[1] = steady;
    out[2] = min(1, max(0, dark));
    out[3] = min(1, red);
  };
}

// The square of texture space that holds one hand.
function frameOf(uv) {
  let u0 = 1, u1 = 0, v0 = 1, v1 = 0;
  const us = [], vs = [];
  for (let i = 0; i < uv.length; i += 2) {
    us.push(uv[i]);
    vs.push(uv[i + 1]);
  }
  // The odd sliver of the wrist lies elsewhere on the sheet.
  const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1], mu = middle(us), mv = middle(vs);
  for (let i = 0; i < us.length; i++) if (abs(us[i] - mu) < .2 && abs(vs[i] - mv) < .2) {
    u0 = min(u0, us[i]);
    u1 = max(u1, us[i]);
    v0 = min(v0, vs[i]);
    v1 = max(v1, vs[i]);
  }
  const size = 1.03 * max(u1 - u0, v1 - v0);
  return { u: .5 * (u0 + u1 - size), v: .5 * (v0 + v1 - size), size };
}

// The width of that square on the skin, in metres.
function spanOf({ points, uv, triangles, unit }, frame) {
  let skin = 0, flat = 0;
  const [a, b, c] = [0, 0, 0].map(() => new Vector3());
  for (let f = 0; f < triangles.length; f += 3) {
    const [i, j, k] = triangles.slice(f, f + 3);
    b.fromArray(points, 3 * j).sub(a.fromArray(points, 3 * i));
    c.fromArray(points, 3 * k).sub(a);
    skin += b.cross(c).length();
    flat += abs((uv[2 * j] - uv[2 * i]) * (uv[2 * k + 1] - uv[2 * i + 1]) - (uv[2 * j + 1] - uv[2 * i + 1]) * (uv[2 * k] - uv[2 * i]));
  }
  return frame.size * unit * Math.sqrt(skin / flat);
}

// Visit every texel of the hand once, with the triangle it lies in. All of a hand
// takes a second or two, so this goes in small steps.
function* raster({ uv, triangles }, frame, size, visit) {
  const seen = new Uint8Array(size * size), X = [0, 0, 0], Y = [0, 0, 0], w = [0, 0, 0];
  for (let f = 0; f < triangles.length; f += 3) {
    if (f % 96 === 0) yield;
    const t = [triangles[f], triangles[f + 1], triangles[f + 2]];
    t.forEach((i, k) => {
      X[k] = (uv[2 * i] - frame.u) / frame.size * size - .5;
      Y[k] = (uv[2 * i + 1] - frame.v) / frame.size * size - .5;
    });
    const area = (X[1] - X[0]) * (Y[2] - Y[0]) - (Y[1] - Y[0]) * (X[2] - X[0]);
    if (abs(area) < 1e-6 || X.some(x => x < -9 || x > size + 9) || Y.some(y => y < -9 || y > size + 9)) continue;
    for (let j = max(0, Math.ceil(min(...Y) - .5)); j <= min(size - 1, max(...Y) + .5); j++)
      for (let i = max(0, Math.ceil(min(...X) - .5)); i <= min(size - 1, max(...X) + .5); i++) {
        w[1] = ((i - X[0]) * (Y[2] - Y[0]) - (j - Y[0]) * (X[2] - X[0])) / area;
        w[2] = ((X[1] - X[0]) * (j - Y[0]) - (Y[1] - Y[0]) * (i - X[0])) / area;
        w[0] = 1 - w[1] - w[2];
        const at = j * size + i;
        if (seen[at] || w[0] < -.02 || w[1] < -.02 || w[2] < -.02) continue;
        seen[at] = 1;
        visit(at, t, w);
      }
  }
  return seen;
}

const byte = x => max(0, min(255, Math.round(x)));
function sheet(data, width, height, type = UnsignedByteType) {
  const texture = new DataTexture(data, width, height, RGBAFormat, type);
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  texture.name = 'Hand_relief';
  return texture;
}

function* draw(surface, frame, size) {
  const { points, normals } = surface, sample = sampler(surface), out = [0, 0, 0, 0];
  const data = new Uint16Array(4 * size * size), fine = size >= 2048, { toHalfFloat } = DataUtils;
  const mix = (list, t, w, k) => w[0] * list[3 * t[0] + k] + w[1] * list[3 * t[1] + k] + w[2] * list[3 * t[2] + k];
  const seen = yield* raster(surface, frame, size, (at, t, w) => {
    sample(mix(points, t, w, 0), mix(points, t, w, 1), mix(points, t, w, 2), mix(normals, t, w, 0), mix(normals, t, w, 1), mix(normals, t, w, 2), fine, out);
    data[4 * at] = toHalfFloat(out[0] / RELIEF_SPAN);
    data[4 * at + 1] = toHalfFloat(out[1] / RELIEF_SPAN);
    data[4 * at + 2] = toHalfFloat(out[2]);
    data[4 * at + 3] = toHalfFloat(out[3]);
  });
  // Carry the edge colours outwards, or filtering would show the seams.
  let front = [];
  for (let at = 0; at < size * size; at++) if (seen[at]) front.push(at);
  for (let round = 0; round < 8; round++) {
    yield;
    const next = [];
    for (const at of front) for (const step of [1, -1, size, -size]) {
      const to = at + step;
      if (to < 0 || to >= size * size || seen[to]) continue;
      seen[to] = 1;
      data.copyWithin(4 * to, 4 * at, 4 * at + 4);
      next.push(to);
    }
    front = next;
  }
  return sheet(data, size, size, HalfFloatType);
}

const drawn = new WeakMap();

// Joint angles that move the folds. Slot 0 means no hand. Each hand then has one
// for the palm and one for every joint of its digits.
const palmSlot = hand => 1 + 16 * hand, slotOf = (hand, digit, k) => palmSlot(hand) + 1 + 3 * digit + k;
const SLOTS = 33;

// Without the shader of the skin a hand has an attribute and varyings of its own. With it,
// its numbers travel in what the head uses for the mouth (../skin/shader.mjs), and its
// place on the sheet follows from the map.
const own = {
  vertex: `attribute vec4 ${ATTRIBUTES.hand};\nvarying vec4 vHandSkin;\nvarying float vHandPart;\n`,
  fragment: 'varying vec4 vHandSkin;\nvarying float vHandPart;\n',
  hand: (strength, fold, part) => `vHandSkin = vec4(${ATTRIBUTES.hand}.xy, ${strength}, ${fold});\n  vHandPart = ${part};`,
};
const shared = {
  vertex: '',
  fragment: /* glsl */`
uniform vec4 handFrames[2];
vec4 handHere() {
  vec4 frame = handFrames[vSkinPlace.x > 0.0 ? 0 : 1];
  return vec4(vMapUv * frame.xy + frame.zw, vSkinPlace.y > skinDivide.x ? vec2(0.0) : vSkinSite.xy);
}
#define vHandSkin handHere()
#define vHandPart (vSkinPlace.y > skinDivide.x ? 0.0 : vSkinSite.z)
`,
  hand: (strength, fold, part) => `if (vSkinPlace.y <= skinDivide.y) vSkinSite.xyz = vec3(${strength}, ${fold}, ${part});`,
};
const vertexHead = way => /* glsl */`
uniform float handBend[${SLOTS}];
${way.vertex}`;
// `inside`: Creases of the palm deepen as the hand closes. The back of a knuckle is pulled smooth.
// `steady`: The cords on the back sink in as the knuckles rise.
const vertexBody = (way, [joint, lines]) => /* glsl */`
{
  float slot = ${joint}, low = floor(slot), packed = ${lines}, palmar = fract(0.5 * packed) * 2.0, fade = floor(0.5 * packed) / 64.0;
  float bend = slot < 0.5 ? 0.0 : mix(handBend[int(low)], handBend[int(min(low + 1.0, ${SLOTS}.0 - 1.0))], slot - low);
  float inside = 0.62 + 0.6 * smoothstep(0.1, 1.2, bend), outside = 1.1 - 0.72 * smoothstep(0.15, 1.1, bend);
  float steady = 1.0 - 0.6 * (1.0 - palmar) * smoothstep(0.2, 1.1, bend);
  ${way.hand('slot < 0.5 ? 0.0 : steady * fade', 'mix(outside, inside, palmar)', 'slot < 0.5 ? 0.0 : fade')}
}
`;
const fragmentHead = /* glsl */`
uniform sampler2D handRelief;
uniform float handHeight;
uniform float handSpan;
`;
// `seen`: Metres of skin under a pixel. Where one covers several lines, the map has averaged them away and needn't be read.
// Steps of a point of the map at least, for a slope without corners.
// Skin that is squeezed into a fold, or lies askew under its smooth normal, shows no lines. Elsewhere they get no steeper than 35 degrees.
const fragmentNormal = /* glsl */`
#ifndef FLAT_SHADED
{
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  float seen = 1.0 - smoothstep(0.0011, 0.0015, handSpan * max(length(handX), length(handY)));
  if (vHandSkin.z > 0.0 && seen > 0.0) {
    vec2 part = vec2(vHandSkin.w, 1.0) * vHandSkin.z;
    float point = 1.0 / float(textureSize(handRelief, 0).x);
    vec2 far = max(vec2(1.0), point / max(vec2(length(handX), length(handY)), 1e-9));
    float here = dot(textureGrad(handRelief, vHandSkin.xy, handX, handY).rg, part);
    vec2 slope = (vec2(dot(textureGrad(handRelief, vHandSkin.xy + far.x * handX, handX, handY).rg, part), dot(textureGrad(handRelief, vHandSkin.xy + far.y * handY, handX, handY).rg, part)) - here) / far;
    vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
    float det = dot(sx, r1) * faceDirection;
    vec3 tilt = seen * handHeight * sign(det) * (slope.x * r1 + slope.y * r2);
    float squeezed = handSpan * handSpan * (dot(handX, handX) + dot(handY, handY)) / max(dot(sx, sx) + dot(sy, sy), 1e-20);
    tilt *= min(1.0, 3.0 / squeezed) * smoothstep(0.1, 0.5, abs(det) / max(length(cross(sx, sy)), 1e-20));
    tilt *= min(1.0, 0.7 * abs(det) / max(length(tilt), 1e-12));
    normal = normalize(abs(det) * normal - tilt);
  }
}
#endif
`;
// Skin may be drawn from both sides, but a hand is closed. Along the outline of
// a finger its far side lies as deep as its near side and would show through
// as a row of dark points.
// Whatever compares neighbouring pixels stays outside the branch. At the wrist
// one of them is skin of the arm, some graphics cards then find no difference
// at all, and a normal of no length is black.
// `tight`: Tight skin over a bent knuckle presses the blood away and looks paler.
const fragmentColour = /* glsl */`
vec2 handX = dFdx(vHandSkin.xy), handY = dFdy(vHandSkin.xy);
if (vHandSkin.z > 0.0) {
#ifdef DOUBLE_SIDED
  if (!gl_FrontFacing) discard;
#endif
  vec2 stain = textureGrad(handRelief, vHandSkin.xy, handX, handY).ba * vHandSkin.z;
  stain.x *= clamp(vHandSkin.w, 0.0, 1.3);
  float tight = smoothstep(0.8, 0.42, vHandSkin.w);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.72, 0.5, 0.45), stain.x) * mix(vec3(1.0), mix(vec3(1.05, 0.84, 0.82), vec3(1.08, 1.05, 1.02), tight), stain.y);
}
`;

// The same weights as in the vertex shader, for renderers that move the surface.
function strength(bend, palmar, fade) {
  const inside = .62 + .6 * smooth(.1, 1.2, bend), outside = 1.1 - .72 * smooth(.15, 1.1, bend);
  return { steady: fade * (1 - .6 * (1 - palmar) * smooth(.2, 1.1, bend)), fold: outside + (inside - outside) * palmar };
}

// One height map for both hands as they are bent now, the left one first.
function heights(picture, surfaces, frames, { handJoint, handPalm, handLines }, bend) {
  const { data, width: size } = picture.image, { fromHalfFloat } = DataUtils, both = new Uint8Array(8 * size * size).fill(128);
  surfaces.forEach((surface, hand) => {
    const { vertices } = surface, frame = frames[hand], mirrored = frame.lean !== frames[0].lean;
    const weights = Array.from(vertices, id => strength(bend[Math.round(handJoint.get(id))], handPalm.get(id), handLines.get(id)));
    finish(raster(surface, frame, size, (at, t, w) => {
      const from = mirrored ? at + size - 1 - 2 * (at % size) : at;
      let fold = 0, steady = 0;
      for (let k = 0; k < 3; k++) {
        const own = weights[t[k]];
        fold += w[k] * own.fold * own.steady;
        steady += w[k] * own.steady;
      }
      const value = byte(127.5 + 255 * (fold * fromHalfFloat(data[4 * from]) + steady * fromHalfFloat(data[4 * from + 1])));
      const to = 4 * (2 * size * Math.floor(from / size) + from % size + hand * size);
      both.fill(value, to, to + 3);
    }));
  });
  const texture = sheet(both, 2 * size, size);
  texture.channel = 3;
  return texture;
}

// Refining the skin puts a point halfway along each edge, with the mean of the
// numbers at its ends. A joint has no mean with one of another finger, and the
// lines keep to their steps.
export function refineHandRelief(geometry) {
  const { handJoint, handPalm, handLines } = skinFields(geometry), { sourceEdges, sourceVertexCount } = geometry.userData;
  if (!handJoint) return;
  sourceEdges?.forEach(([a, b], k) => {
    const from = handJoint.get(a), to = handJoint.get(b), i = sourceVertexCount + k;
    handJoint.set(i, from && to && abs(from - to) === 1 ? .5 * (from + to) : max(from, to));
    handLines.set(i, floor(32 * (handLines.get(a) + handLines.get(b))) / 64);
    handPalm.set(i, .5 * (handPalm.get(a) + handPalm.get(b)));
  });
}

// Install on a figure in its fitted bind pose. The finger joints are
// read whenever the hand is drawn.
export function* installHandRelief(figure) {
  const body = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  if (!figure.atLeast('skin', 'mapped') || !body?.geometry.attributes.uv || !figure.bones.thumb_03_l || !body.material.map) return {};
  const size = figure.atLeast('skin', 'layered') ? 2048 : 1024, source = body.geometry;
  const { count } = source.attributes.position;
  const fitted = fittedPositions(body), surfaces = [], hinges = [];
  for (const side of ['left', 'right']) {
    yield;
    surfaces.push(handSurface(body, side, fitted));
  }
  yield;
  const geometry = shareGeometry(source), skin = skinFields(geometry).add('hand');
  const frames = surfaces.map(s => frameOf(s.uv)), p = new Vector3(), n = new Vector3(), q = new Vector3();
  surfaces.forEach((surface, hand) => {
    const { model, points, normals, uv, digit, shares, vertices } = surface, joints = handJoints(model), frame = frames[hand];
    DIGITS.forEach((d, i) => joints[d].forEach((j, k) => (hinges[slotOf(hand, i, k)] = j.hinge)));
    const place = (i, k) => (uv[2 * i + k] - (k ? frame.v : frame.u)) / frame.size;
    // Both hands share one map. The right one may lie mirrored on the sheet.
    let lean = 0;
    for (let i = 0; i < vertices.length; i++) lean += (digit[5 * i] - digit[5 * i + 4]) * (place(i, 0) - .5);
    frame.lean = Math.sign(lean);
    for (let i = 0; i < vertices.length; i++) {
      let u = place(i, 0);
      const v = place(i, 1);
      if (frame.lean !== frames[0].lean) u = 1 - u;
      p.fromArray(points, 3 * i);
      n.fromArray(normals, 3 * i);
      let slot = palmSlot(hand), pad = model.palm.normal, own = 0, best = Infinity;
      for (let d = 1; d < 5; d++) if (digit[5 * i + d] > digit[5 * i + own]) own = d;
      if (digit[5 * i + own] > .5) joints[DIGITS[own]].forEach((j, k) => {
        const s = abs(q.copy(p).sub(j.p).dot(j.next) - (k ? 0 : .5 * j.length));
        if (s < best) {
          best = s;
          slot = slotOf(hand, own, k);
          pad = j.pad;
        }
      });
      skin.handPlace.set(vertices[i], u, v);
      skin.handJoint.set(vertices[i], slot);
      skin.handLines.set(vertices[i], smooth(.04, .8, shares[i]));
      skin.handPalm.set(vertices[i], min(.999, smooth(-.2, .4, n.dot(pad))));
    }
  });
  yield;
  // Where the rest of the skin falls beside the two hands, for the height map.
  const sheetUv = new BufferAttribute(new Float32Array(2 * count), 2), { position, uv } = source.attributes;
  for (let i = 0; i < count; i++) {
    const hand = position.getX(i) > 0 ? 0 : 1, frame = frames[hand];
    const along = (uv.getX(i) - frame.u) / frame.size, u = frame.lean !== frames[0].lean ? 1 - along : along, v = (uv.getY(i) - frame.v) / frame.size;
    sheetUv.setXY(i, .5 * (hand + max(0, min(1, u))), v);
    // Skin beyond the wrist keeps its coordinates, so that the edge can fade.
    if (!skin.handJoint.get(i)) skin.handPlace.set(i, u, v);
  }
  const full = source.userData.fullIndex ?? source.index;
  Object.assign(geometry.userData, source.userData);
  body.geometry = geometry;
  geometry.setAttribute('uv3', sheetUv);
  const bend = new Float32Array(SLOTS), material = body.material;
  // Figures from one base share the map, which is drawn when first needed.
  function* paint() {
    let sizes = drawn.get(full);
    if (!sizes) drawn.set(full, sizes = new Map());
    if (!sizes.has(size)) {
      const made = yield* draw(surfaces[0], frames[0], size);
      // Someone else may have been quicker.
      if (!sizes.has(size)) sizes.set(size, made);
    }
    return sizes.get(size);
  }
  const picture = () => finish(paint());
  // From the map to the sheet: twice a factor, then twice what is added.
  const sheets = frames.map(({ u, v, size, lean }) => lean !== frames[0].lean ? new Vector4(-1 / size, 1 / size, 1 + u / size, -v / size) : new Vector4(1 / size, 1 / size, -u / size, -v / size));
  const height = RELIEF_SPAN * surfaces[0].unit, span = spanOf(surfaces[0], frames[0]);
  function read() {
    hinges.forEach((hinge, i) => (bend[i] = 2 * Math.acos(min(1, abs(hinge.rest.dot(hinge.bone.quaternion))))));
    for (const hand of [0, 1]) bend[palmSlot(hand)] = .5 * (bend[slotOf(hand, 2, 0)] + bend[slotOf(hand, 3, 0)]);
  }
  reshade(material, ':hands', shader => {
    const together = shader.vertexShader.includes('vSkinSite'), way = together ? shared : own;
    Object.assign(shader.uniforms, { handBend: { value: bend }, handRelief: { value: picture() }, handHeight: { value: height }, handSpan: { value: span }, handFrames: { value: sheets } });
    shader.vertexShader = vertexHead(way) + edit('hands', shader.vertexShader).replace('#include <skinning_vertex>', vertexBody(way, handReader(together)) + '#include <skinning_vertex>');
    shader.fragmentShader = '' + edit('hands', shader.fragmentShader)
      .replace('void main() {', fragmentHead + way.fragment + 'void main() {')
      .replace('#include <map_fragment>', '#include <map_fragment>' + fragmentColour)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>' + fragmentNormal);
  });
  // Solvers may bend fingers after the pose, so read them as they are drawn.
  const drawing = material.onBeforeRender;
  material.onBeforeRender = (...args) => {
    drawing.apply(material, args);
    read();
  };
  const occlusion = createHandOcclusion(surfaces.map(s => s.model), surfaces[0].unit);
  occlusion.occlude(material, 'vHandPart');
  const nails = figure.lod[0].find(mesh => mesh.name === 'LOD0_nails');
  if (nails) occlusion.occlude(nails.material);
  material.userData.hands = {
    height, paint,
    get bend() {
      read();
      return bend;
    },
  };
  // Other parts of the skin may bring a height map of their own.
  const film = body.userData.film ??= {}, had = Object.getOwnPropertyDescriptor(film, 'displacement');
  let made;
  Object.defineProperty(film, 'displacement', { configurable: true, enumerable: true, get() {
    made?.dispose();
    read();
    const own = { map: made = heights(picture(), surfaces, frames, skin, bend), scale: height, mid: .5 };
    const other = had?.get ? had.get.call(film) : had?.value;
    return other ? [other, own].flat() : own;
  } });
  return {
    dispose() {
      made?.dispose();
      delete film.displacement;
      if (had) Object.defineProperty(film, 'displacement', had);
      body.geometry = source;
      releaseShared(geometry, source);
    },
  };
}
