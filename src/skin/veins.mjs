// Veins under the skin of the arms, feet and temples. The large ones keep the
// plan that anatomy shares: one trunk on the thumb side of the arm, one on the
// side of the little finger, a bridge at the elbow, an arch over the back of
// the hand (Standring, Gray's Anatomy, 42nd ed., ch. 49). How they branch, wind,
// join and sink away follows from the person's seed, and differs left from right.
//
// A vein is a line of points on the skin with a radius and a depth in
// millimetres. Tissue above it blurs its colour, and a shallow one stands out.
import { CatmullRomCurve3, Vector3 } from 'three';
import { finish, made } from '../shared/pose-grid.mjs';
import { random, smooth } from './chart.mjs';
import { exit } from './layers.mjs';
import { frameAt, limb } from './places.mjs';

const { abs, ceil, exp, floor, hypot, max, min, PI, round, sin, sqrt } = Math;
const lerp = (a, b, t) => a + (b - a) * t;

// A smooth line through places on a limb that strays from them a little.
function wind(place, knots, next, stray, dense) {
  const phases = [next(), next(), next(), next()].map(x => 2 * PI * x), out = [], at = i => knots[max(0, min(knots.length - 1, i))];
  for (let i = 0; i + 1 < knots.length; i++) for (let k = i ? 1 : 0, steps = dense ?? max(6, min(18, round(45 * abs(knots[i + 1][0] - knots[i][0])))); k <= steps; k++) {
    const s = k / steps, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const [t, angle] = [0, 1].map(j => .5 * (2 * b[j] + (c[j] - a[j]) * s + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * s * s + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * s ** 3));
    // Veins wind more the shorter the wave, up to a few millimetres.
    const w = stray * (.62 * sin(15 * t + phases[0]) + .38 * sin(34 * t + phases[1])), v = .1 * stray / 25 * sin(21 * t + phases[2]);
    const p = place([t + v, angle + w]);
    if (p) out.push(p);
  }
  return out;
}

function* arm(surface, side, next, lines) {
  const place = limb(surface, 'arm', side), [index, pinky, middle] = ['index_01', 'pinky_01', 'middle_01'].map(name => surface.joints.get(name + '_' + side));
  if (!place) return;
  const give = (amount, spread) => amount + spread * (2 * next() - 1), chance = share => next() < share;
  const add = (radius, depth, knots, { stray = 7, ends = [0, 0], rank = next() } = {}) => {
    const points = wind(place, knots, next, stray);
    if (points.length > 2) lines.push({ points, radius, depth, ends, rank, phase: 20 * next() });
  };
  // The trunks. Where one is strong the other is often weak.
  const share = next(), radial = knots => knots.map(([t, a]) => [t, a + turn[0]]), turn = [give(0, 14), give(0, 14)];
  const cephalic = radial([[2.42 + .15 * next(), 38], [2.2, 58], [2, 70], [1.8, 88], [1.55, 108], [1.3, 124], [1.05, 138], [.8, 142]]);
  const basilic = [[2.5 + .15 * next(), -44], [2.25, -56], [2, -78], [1.78, -100], [1.5, give(-124, 12)], [1.2, -140], [.95, -146], [.7, -128]].map(([t, a]) => [t, a + turn[1]]);
  add(give(1.75, .3) * lerp(.85, 1.15, share), give(1.3, .5), cephalic, { ends: [.02, .3], rank: .25 * next() });
  add(give(1.7, .3) * lerp(1.15, .85, share), give(1.4, .5), basilic, { ends: [.02, .3], rank: .35 * next() });
  yield;
  // Two that cross the back of the forearm on their way to the trunks.
  if (chance(.8)) add(give(1.5, .3), give(1.2, .4), [[2.06, give(12, 6)], [1.86, give(18, 8)], [1.66, give(38, 12)], [1.46, give(66, 12)], [1.24, 100 + turn[0]], [1.05, 124 + turn[0]]], { ends: [.12, .3], stray: 7, rank: .45 * next() });
  if (chance(.7)) add(give(1.35, .3), give(1.3, .4), [[2.02, give(-24, 7)], [1.8, give(-34, 9)], [1.58, give(-58, 12)], [1.36, give(-92, 12)], [1.18, -126 + turn[1]]], { ends: [.14, .3], stray: 7, rank: .2 + .5 * next() });
  // The bridge in front of the elbow, as one line or as a fork.
  const low = give(1.22, .07);
  if (chance(.6)) add(1.8, give(1.2, .4), [[low, 128 + turn[0]], [low - .13, 165], [low - .27, 200], [.88, 214 + turn[1]]], { ends: [.05, .25], rank: .3 * next() });
  else {
    const mid = give(1.3, .06);
    add(1.5, give(1.3, .4), [[mid, 176], [mid - .12, 156], [mid - .28, 140 + turn[0]]], { rank: .5 * next() });
    add(1.5, give(1.3, .4), [[mid, 176], [mid - .12, 194], [mid - .3, 212 + turn[1]]], { rank: .5 * next() });
  }
  yield;
  // The thin ones on the inner side of the wrist, seen by their colour alone.
  for (let i = 0, count = 2 + floor(3 * next()); i < count; i++) {
    const a = 150 + 62 * (i + next()) / count, reach = give(.42, .16);
    add(give(.75, .2), give(1.1, .3), [[2.03, a + give(0, 8)], [1.9, a], [2 - .6 * reach, a + give(0, 12)], [2 - reach, a + give(0, 18)]], { ends: [.12, .4], stray: 9, rank: .15 + .6 * next() });
  }
  add(give(1.15, .3), give(1.7, .5), [[1.92, 176], [1.7, give(178, 14)], [1.48, give(180, 16)], [low, give(178, 8)]], { ends: [.25, .1], rank: .2 + .8 * next() });
  // Branches over the forearm, from one trunk towards the other.
  for (let i = 0, count = 3 + floor(4 * next()); i < count; i++) {
    if (!(i % 3)) yield;
    const t = give(1.55, .32), way = chance(.5), start = way ? 112 : -118, size = give(1, .35), over = chance(.65) ? 0 : 1;
    const span = (over ? -1 : 1) * (way ? -1 : 1) * give(75, 35);
    add(size, give(1.7, .6), [[t, start], [t + give(.08, .1), start + .3 * span], [t + give(.17, .12), start + .7 * span], [min(1.97, t + give(.3, .12)), start + span]], { ends: [.04, .35], stray: 11, rank: next() });
  }
  yield;
  // Back of the hand, in units of its length and millimetres towards the thumb.
  // A vein comes up between every two fingers, they join in twos and threes, and
  // an arch collects them.
  const net = (radius, depth, knots, { stray = 2.3, ends = [0, 0], rank = next() } = {}) => {
    const points = wind(([t, x]) => place([t, 0, x]), knots, next, stray);
    if (points.length > 2) lines.push({ points, radius, depth, ends, rank, phase: 20 * next() });
  };
  const across = index.clone().sub(pinky).normalize(), roots = ['index', 'middle', 'ring', 'pinky'].map(name => surface.joints.get(name + '_01_' + side).clone().sub(middle).dot(across) * 1000);
  const spread = roots[0] - roots[3], centre = .5 * (roots[0] + roots[3]), bow = give(.2, .1), lift = give(0, .14), peak = give(2.55, .1);
  const arch = x => peak - bow * ((x - centre) / (.5 * spread)) ** 2 + lift * (x - centre) / spread;
  const heads = [roots[0] + 7, .5 * (roots[0] + roots[1]), .5 * (roots[1] + roots[2]), .5 * (roots[2] + roots[3]), roots[3] - 5];
  const feet = heads.map(x => lerp(centre, x, .74) + give(0, 5));
  // Two that share a foot make a Y.
  for (let i = 1; i < 5; i++) if (chance(.45)) feet[i] = feet[i - 1] - 1.2;
  // In some hands the arch is open on one side.
  const open = chance(.55) ? 0 : chance(.5) ? .45 : -.45;
  net(give(1.35, .4), give(1.1, .4), [0, .25, .5, .75, 1].map(q => {
    const k = open > 0 ? open + q * (1 - open) : q * (1 + open);
    const x = lerp(feet[0], feet[4], k);
    return [arch(x) + give(0, .045), x];
  }), { ends: [.08, .08], rank: .55 * next() });
  heads.forEach((x, i) => {
    if (chance(.22)) return;
    const y = feet[i], top = give(2.9, .04), low = arch(y);
    net(give(1.15, .45), give(1.1, .45), [[top, x + give(0, 1.5)], [lerp(top, low, .35), lerp(x, y, .25) + give(0, 2.5)], [lerp(top, low, .7), lerp(x, y, .75) + give(0, 2.5)], [low, y]], { ends: [.12, 0], rank: .1 + .6 * next() });
    // Its two roots run beside the knuckles.
    for (const way of [-1, 1]) if (chance(.6)) net(.7, give(1.2, .4), [[top + .12, x + way * give(6, 1.5)], [top + .04, x + way * 3], [top - .06, x + give(0, 1)]], { ends: [.4, .1], stray: .6, rank: .4 + .6 * next() });
  });
  yield;
  // From the arch to the trunks, and a few cross links.
  const goals = [[1.95, 21, .8], [1.93, -21, -.8], [1.75, give(4, 12), give(0, .4)]];
  goals.forEach(([t, a, share], i) => {
    const x = centre + share * .45 * spread;
    if (i < 2 || chance(.55)) net(give(1.4, .3), give(1.2, .4), [[arch(x), x], [2.32, lerp(x, a, .35) + give(0, 3)], [2.12, lerp(x, a, .75) + give(0, 2)], [t, a]], { ends: [.05, i < 2 ? .15 : .4], rank: i < 2 ? .4 * next() : next() });
  });
  for (let i = 0; i < 4; i++) if (chance(.5)) {
    const x = centre + give(0, .4 * spread), t = give(2.6, .16), way = chance(.5) ? 1 : -1;
    net(.8, give(1.4, .4), [[t, x], [t - .05, x + way * 5], [t - .13, x + way * give(12, 4)]], { ends: [.1, .1], stray: 1, rank: .3 + .7 * next() });
  }
}

function* foot(surface, side, next, lines) {
  const leg = limb(surface, 'leg', side), place = leg && (([t, angle]) => leg([t + 1, angle]));
  if (!place) return;
  const give = (amount, spread) => amount + spread * (2 * next() - 1);
  const add = (radius, depth, knots, { stray = 8, ends = [0, 0], rank = next() } = {}) => {
    const points = wind(place, knots, next, stray);
    if (points.length > 2) lines.push({ points, radius, depth, ends, rank, phase: 20 * next() });
  };
  const arch = give(1.68, .07), bow = a => arch - .16 * (a / 60) ** 2;
  add(1.5, give(1.2, .4), [-62, -30, 0, 30, 60].map(a => [bow(a) + give(0, .02), a]), { ends: [.1, .02], rank: .4 * next() });
  yield;
  // The long vein in front of the inner ankle, and the short one behind the outer.
  add(1.9, give(1.3, .4), [[bow(60), 60], [1.3, 72], [1.05, 64], [.9, 62], [.7, give(80, 12)], [.45, give(98, 14)]], { ends: [0, .45], rank: .25 * next() });
  add(1.4, give(1.6, .5), [[bow(-62), -62], [1.25, -82], [1, -116], [.8, -142], [.55, -165]], { ends: [0, .5], rank: .2 + .7 * next() });
  for (const a of [-45, -20, 4, 26, 46]) if (next() < .8) add(give(.95, .25), give(1.2, .4), [[2.02, a + give(0, 5)], [1.86, a + give(0, 6)], [bow(a), a + give(0, 10)]], { ends: [.25, 0], rank: .2 + .8 * next() });
  for (let i = 0; i < 2; i++) if (next() < .7) add(1, give(1.5, .4), [[bow(0), give(0, 25)], [1.45, give(10, 25)], [1.2, give(25, 25)], [1.05, give(50, 10)]], { ends: [0, .3], rank: .2 + .8 * next() });
}

// The vessel in front of the ear forks above the cheekbone. One branch climbs under
// the hair, the other winds over the temple to the forehead. A short one runs beside
// the brow. Laid out in millimetres round the temple, back and up.
function temple(surface, side, next, lines) {
  const sign = side === 'l' ? 1 : -1, frame = frameAt(surface, 'temple_' + side);
  if (!frame) return;
  const { point, n, x, y } = frame, { points: at, index } = surface, faces = surface.held(/^head$/).filter(f => {
    const i = 3 * index.getX(f);
    return hypot(at[i] - point.x, at[i + 1] - point.y, at[i + 2] - point.z) < .07;
  });
  const give = (a, b) => a + b * (2 * next() - 1), skin = (back, up) => exit(surface, faces, point.clone().addScaledVector(x, .001 * sign * back).addScaledVector(y, .001 * up).addScaledVector(n, -.03), n);
  // A curve through the knots that swings to either side in bends of uneven length.
  const add = (radius, depth, knots, swing, { ends, rank, low = 1 }) => {
    const path = new CatmullRomCurve3(knots.map(([a, b]) => new Vector3(a, b, 0)), false, 'centripetal'), total = path.getLength(), count = ceil(total / 1.5), points = [], flat = [];
    const [a, b, c] = [next(), next(), next()].map(v => 2 * PI * v), long = give(34, 7);
    for (let i = 0; i <= count; i++) {
      const p = path.getPointAt(i / count), t = path.getTangentAt(i / count), l = i / count * total, turn = 2 * PI * l / long + 1.1 * sin(l / 17 + b);
      const off = swing * (.75 * sin(turn + a) + .25 * sin(2.3 * turn + c)) * min(1, l / 8), place = [p.x - t.y * off, p.y + t.x * off], found = skin(...place);
      flat.push(place);
      if (found) points.push(found);
    }
    if (points.length > 2) lines.push({ points, radius, depth, ends, rank, low, phase: 20 * next() });
    return flat;
  };
  const rank = .45 + .5 * next(), swing = give(3, 1.2), lift = give(0, 5), fork = [give(9, 3), give(-16, 4) + lift];
  const main = add(give(1.05, .2), give(1.7, .4), [[give(22, 2), -42], [give(17, 2), -29], fork, [give(-3, 4), give(-3, 3) + lift], [give(-15, 4), give(10, 5) + lift], [give(-31, 4), give(20, 7) + lift]], swing, { ends: [.25, .45], rank, low: .6 });
  const far = ([a, b]) => hypot(a - fork[0], b - fork[1]), foot = main.reduce((a, b) => far(b) < far(a) ? b : a);
  add(give(.85, .15), give(1.8, .4), [foot, [give(11, 3), 2 + lift], [give(7, 4), 24 + lift]], .8 * swing, { ends: [.1, .4], rank: rank + .1, low: .55 });
  if (next() < .6) add(give(.75, .15), give(1.5, .4), [[give(-7, 3), -24], [give(-10, 3), -13], [give(-17, 3), give(-3, 3)]], .5 * swing, { ends: [.35, .4], rank: give(.7, .25), low: .3 });
}

/** The veins of a person, each with how strongly it shows for `amount` from 0 to 1. */
export const veinLines = (surface, options) => finish(drawVeins(surface, options));
function* drawVeins(surface, { amount, seed }) {
  const lines = [];
  for (const [i, make] of [arm, foot, temple].entries()) for (const [j, side] of ['l', 'r'].entries()) {
    yield;
    yield* made(make(surface, side, random((seed ^ 0x7e1f + 977 * (2 * i + j)) >>> 0), lines));
  }
  // With a little, only the largest show. With all, the thin ones follow.
  return lines.map(line => ({ ...line, show: smooth(-.05, .4, 1.15 * amount - .75 * line.rank) * min(1, .35 + .75 * amount) })).filter(line => line.show > .03);
}

/** One item of paint per vein, for `skinLayers`. `raise` is the height of a large vein in millimetres. */
export const paintVeins = (surface, options) => finish(paintingVeins(surface, options));
export function* paintingVeins(surface, { amount, seed, raise, clear = 1 }) {
  return (yield* drawVeins(surface, { amount, seed })).map(({ points, radius, depth, ends, show, phase, low = 1 }) => {
    const n = points.length, x = new Float64Array(3 * n), length = new Float64Array(n);
    points.forEach((p, i) => {
      p.toArray(x, 3 * i);
      if (i) length[i] = length[i - 1] + p.distanceTo(points[i - 1]);
    });
    const total = length[n - 1], blur = .001 * (radius + .75 * depth), wide = .001 + .0014 * radius, far = 2.6 * max(blur, wide), thin = 1.15;
    // It surfaces and sinks on its way, and an open end dives under over at least
    // a centimetre and a half.
    const taper = ends.map(share => share && min(.6, max(share, .015 / total)));
    const along = l => {
      const t = l / total, wave = .5 + .28 * sin(l / .023 + phase) + .22 * sin(l / .009 + 1.7 * phase);
      return (taper[0] ? smooth(0, taper[0], t) : 1) * (taper[1] ? smooth(1, 1 - taper[1], t) : 1) * (.6 + .4 * wave);
    };
    const strong = clear * show * min(1, .45 + .4 * radius) * exp(-.16 * depth), high = low * show * .001 * raise * min(1.25, radius / 1.6) * exp(-.35 * max(0, depth - .8)) * thin;
    return {
      spots: points.map((p, i) => [p.x, p.y, p.z, far + (i + 1 < n ? length[i + 1] - length[i] : 0)]),
      paint(p, normal, out, near) {
        let best = far * far, l = 0;
        for (const i of near) if (i + 1 < n) {
          const o = 3 * i, dx = x[o + 3] - x[o], dy = x[o + 4] - x[o + 1], dz = x[o + 5] - x[o + 2], ax = p[0] - x[o], ay = p[1] - x[o + 1], az = p[2] - x[o + 2];
          const t = max(0, min(1, (ax * dx + ay * dy + az * dz) / (dx * dx + dy * dy + dz * dz || 1)));
          const d = (ax - t * dx) ** 2 + (ay - t * dy) ** 2 + (az - t * dz) ** 2;
          if (d < best) {
            best = d;
            l = lerp(length[i], length[i + 1], t);
          }
        }
        if (best >= far * far) return;
        const d = sqrt(best), here = along(l), edge = smooth(far, .7 * far, d);
        out[2] = max(out[2], strong * here * exp(-((d / blur) ** 2)) * edge);
        out[3] = max(out[3], high * here ** 1.7 * exp(-((d / wide) ** 2)) * edge);
      },
    };
  });
}
