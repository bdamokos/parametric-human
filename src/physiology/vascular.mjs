// Varicose and spider veins of the legs. Sizes follow the CEAP classes (Eklöf et
// al. 2004, J Vasc Surg 40:1248): varicose veins are wider than 3 mm, reticular
// ones 1 to 3 mm, telangiectasias less than 1 mm. The saphenous trunks run deep
// in their own sheath and seldom bulge. Their branches do, on the inner and back
// calf first, and wind between the skin and the muscle.
//
// Everything is drawn on a flat chart of the leg: how far down the chain of
// joints, and the turn from the front towards the inner side.
import { random, smooth } from '../skin/chart.mjs';
import { limb } from '../skin/places.mjs';
import { noise } from '../skin/noise.mjs';
import { finite } from '../math.mjs';

const { abs, atan2, cos, exp, floor, hypot, max, min, PI, sin, sqrt } = Math, TAU = 2 * PI;
const lerp = (a, b, t) => a + (b - a) * t;
const FROM = .22, TO = 2.02, ROWS = 46, TURNS = 24;

// The skin of one leg between groin and ankle as a function from `[t, angle]`,
// smooth between rays that are cast once.
function* chartOf(surface, side) {
  const known = surface.legs ??= new Map();
  if (known.has(side)) return known.get(side);
  const place = limb(surface, 'leg', side), grid = new Float64Array(3 * ROWS * TURNS);
  if (!place) return null;
  for (let i = 0; i < ROWS; i++) {
    if (i % 4 === 0) yield;
    let last = null;
    for (let j = 0; j < TURNS; j++) {
      // A ray that misses, as between the thighs, takes the place of its neighbour.
      const p = place([lerp(FROM, TO, i / (ROWS - 1)), 360 * j / TURNS]) ?? last;
      if (!p) return known.set(side, null).get(side);
      (last = p).toArray(grid, 3 * (i * TURNS + j));
    }
  }
  const weights = s => [.5 * (-s + 2 * s * s - s ** 3), .5 * (2 - 5 * s * s + 3 * s ** 3), .5 * (s + 4 * s * s - 3 * s ** 3), .5 * (s ** 3 - s * s)];
  const at = ([t, angle], out = [0, 0, 0]) => {
    const y = max(0, min(ROWS - 1.001, (t - FROM) / (TO - FROM) * (ROWS - 1))), x = ((angle / 360) % 1 + 1) % 1 * TURNS, i = floor(y), j = floor(x), a = weights(y - i), b = weights(x - j);
    out.fill(0);
    for (let m = 0; m < 4; m++) for (let n = 0; n < 4; n++) {
      const o = 3 * (max(0, min(ROWS - 1, i + m - 1)) * TURNS + (j + n - 1 + TURNS) % TURNS), w = a[m] * b[n];
      for (let k = 0; k < 3; k++) out[k] += w * grid[o + k];
    }
    return out;
  };
  // Millimetres of skin to one unit down the leg and to one degree round it.
  const far = (p, q) => 1000 * hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const scale = ([t, a]) => [far(at([t - .02, a]), at([t + .02, a])) / .04, far(at([t, a - 4]), at([t, a + 4])) / 8].map(x => max(.2, x));
  /** The place `x` millimetres towards the inner side and `y` down the leg. */
  const beside = ([t, a], x, y, [along, round] = scale([t, a])) => [t + y / along, a + x / round];
  known.set(side, { at, scale, beside });
  return known.get(side);
}

// A cord follows its course the way a river does: the angle to the course swings
// like a sine along the length of the cord (Langbein and Leopold 1966, USGS
// Prof Paper 422-H), here with a new swing and length for every loop. Beyond
// about 90 degrees a loop doubles back.
function meander(chart, course, next, { radius, wild, step = 2 }) {
  // Each place tells how strongly the cord winds there.
  const guide = [], at = i => course[max(0, min(course.length - 1, i))];
  for (let i = 0; i + 1 < course.length; i++) for (let k = 0; k < 10; k++) {
    const s = k / 10;
    guide.push([0, 1].map(j => {
      const [a, b, c, d] = [-1, 0, 1, 2].map(n => at(i + n)[j]);
      return .5 * (2 * b + (c - a) * s + (2 * a - 5 * b + 4 * c - d) * s * s + (3 * b - a - 3 * c + d) * s ** 3);
    }));
  }
  guide.push(course.at(-1));
  const out = [];
  let place = guide[0], goal = 1, phase = 0, way = next() < .5 ? 1 : -1, drift = 0, lean = 0, knot = 0, swing, length, steps = 0, tilt = null, closest = Infinity;
  // A cord runs nearly straight for a while and then winds up in a knot of loops.
  let loops = next() < .5 ? 0 : 2 + floor(3 * next());
  const turn = () => {
    way = -way;
    if (loops-- > 0) {
      swing = wild * lerp(1.05, 2.05, next());
      length = radius * lerp(5, 11.5, next()) + 4;
      if (next() < .15) way = -way;
      drift = .5 * wild * (2 * next() - 1);
    } else {
      swing = wild * lerp(.12, .55, next());
      length = radius * lerp(9, 20, next()) + 8;
      drift = .3 * wild * (2 * next() - 1);
      loops = 2 + floor(5 * next());
    }
    knot = swing / 2;
  };
  turn();
  while (steps++ < 1500) {
    const scale = chart.scale(place), away = ([t, a]) => [(a - place[1]) * scale[1], (t - place[0]) * scale[0]];
    while (goal < guide.length - 1 && hypot(...away(guide[goal])) < 14 + 3 * radius) goal++;
    const [x, y] = away(guide[goal]);
    out.push(Object.assign([...place], { knot }));
    // At its end, or past it: a cord that missed the end would circle it.
    if (goal === guide.length - 1) {
      closest = min(closest, hypot(x, y));
      if (hypot(x, y) < 6 || hypot(x, y) > closest + 5) break;
    }
    // The course is followed loosely, so a loop does not jerk when the goal moves on.
    const wanted = atan2(x, y);
    if (tilt === null) tilt = wanted;
    tilt += .12 * atan2(sin(wanted - tilt), cos(wanted - tilt));
    lean += .1 * (drift - lean);
    const angle = tilt + lean + way * swing * sin(PI * phase) + .16 * noise(steps / 3.1, radius, 7);
    place = chart.beside(place, step * sin(angle), step * cos(angle), scale);
    phase += step / length;
    if (phase >= 1) {
      phase -= 1;
      turn();
    }
  }
  return out;
}

// Courses of the branches that widen, the likeliest first: `[t, angle]`, with the
// knee at 1, the ankle at 2 and the inner side at 90. `from` joins an earlier one.
const COURSES = [
  { radius: 3.5, rank: 0, course: [[1.04, 104], [1.17, 124], [1.33, 142], [1.5, 138], [1.66, 122], [1.8, 112]] },
  { radius: 2.9, rank: .4, course: [[1.06, 186], [1.2, 172], [1.34, 190], [1.5, 176], [1.62, 160]] },
  { radius: 2.4, rank: .6, from: 0, course: [[1.2, 122], [1.3, 88], [1.42, 58], [1.54, 34]] },
  { radius: 2.2, rank: .9, from: 0, course: [[1.33, 140], [1.4, 170], [1.52, 200], [1.6, 214]] },
  { radius: 3, rank: .74, course: [[.6, 112], [.74, 124], [.87, 118], [.99, 104], [1.08, 106]] },
  { radius: 2.1, rank: 1, from: 0, course: [[1.5, 136], [1.6, 104], [1.72, 82], [1.84, 88]] },
  { radius: 2, rank: 1.05, from: 1, course: [[1.2, 174], [1.12, 210], [1.2, 238], [1.32, 246]] },
  { radius: 2.4, rank: 1.1, course: [[.52, 168], [.66, 160], [.8, 172], [.93, 160]] },
  { radius: 1.9, rank: 1.15, from: 0, course: [[1.66, 122], [1.74, 142], [1.86, 134]] },
];
// Where telangiectasias are commonest: the inner back of the thigh, the hollow of
// the knee and the upper calf (Ruckley et al. 2008), and the outer thigh. The
// webs round the inner ankle come with varicose veins.
const WEBS = [[.72, 142], [.7, -86], [1.02, 168], [1.16, 150], [.9, 96], [.52, -104], [.86, -112], [.58, 160], [1.2, -150], [.44, 128], [.8, -70], [1.3, 172], [1.08, 80], [.62, -128], [.92, 196], [1.4, -118]];

// Paint for a line of places with a radius for each, in millimetres.
function lines(paths, reach) {
  const count = paths.reduce((sum, { places }) => sum + places.length, 0), x = new Float64Array(3 * count), way = new Float64Array(3 * count), long = new Float64Array(count), spots = [];
  let o = 0;
  for (const { places } of paths) places.forEach((p, i) => {
    const next = places[i + 1];
    for (let k = 0; k < 3; k++) {
      x[3 * o + k] = p[k];
      if (next) way[3 * o + k] = next[k] - p[k];
    }
    long[o] = next ? hypot(way[3 * o], way[3 * o + 1], way[3 * o + 2]) : 0;
    spots.push([...p, reach + long[o]]);
    o++;
  });
  // Visits every stretch of line near `p` with the distance along the skin in
  // millimetres and the share of the way from one point to the next.
  const each = (p, n, near, visit) => {
    for (const i of near) {
      if (!long[i]) continue;
      const o = 3 * i, a = p[0] - x[o], b = p[1] - x[o + 1], c = p[2] - x[o + 2], far = reach + long[i];
      if (a * a + b * b + c * c > far * far) continue;
      const t = max(0, min(1, (a * way[o] + b * way[o + 1] + c * way[o + 2]) / (long[i] * long[i]))), u = a - t * way[o], v = b - t * way[o + 1], w = c - t * way[o + 2], off = u * n[0] + v * n[1] + w * n[2];
      visit(i, t, 1000 * sqrt(max(0, u * u + v * v + w * w - off * off)));
    }
  };
  return { spots, each };
}

// One cord: it rises out of the skin on a wide soft foot, wider where a valve has
// given way, and sinks out of sight at its ends. Its shade tells more than its height.
function rope(chart, path, { radius, show, raise, tint, blood, brown = 0, ends: [start, end], next, sharp }) {
  const seed = floor(1e6 * next()), count = path.length, step = .002, valves = [];
  for (let l = 12 * next(); l < 2 * count; l += 20 + 40 * next()) valves.push([l, lerp(.12, .8, next() ** 1.5) * (.35 + .65 * path[min(count - 1, floor(l / 2))].knot), 4 + 5 * next()]);
  const wide = new Float64Array(count), high = new Float64Array(count), seen = new Float64Array(count), swell = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const l = 1000 * step * i, left = 2 * (count - 1) - l;
    const taper = (start ? smooth(0, start, l) : 1) * (end ? smooth(0, end, left) : 1);
    const blown = valves.reduce((sum, [at, much, size]) => sum + much * exp(-(((l - at) / size) ** 2)), 0);
    swell[i] = min(.9, blown) * taper;
    wide[i] = radius * (.66 + .14 * noise(l / 14, 1, seed) + .16 * path[i].knot + .7 * swell[i]) * (.55 + .45 * taper);
    // It comes up and goes under on its way.
    const up = smooth(-.75, .35, noise(l / 34, 2, seed) + .35 * noise(l / 12, 3, seed) + .45 * path[i].knot + .7 * blown - .15);
    high[i] = taper * lerp(.12, 1, up);
    seen[i] = taper * lerp(.5, .75, up) * (1 + .75 * swell[i]);
  }
  const reach = .001 * 2.9 * wide.reduce((a, b) => max(a, b), 0), { spots, each } = lines([{ places: path.map(p => chart.at(p)) }], reach);
  return { spots, sharp, paint(p, n, out, near) {
    // The nearest stretch gives the distance, all that are close the calibre, so that
    // a cord that widens in a bend shows no ribs.
    let d = Infinity, sum = 0, r = 0, up = 0, deep = 0;
    each(p, n, near, (i, t, away) => {
      const w = (away + .4) ** -5;
      d = min(d, away);
      sum += w;
      r += w * lerp(wide[i], wide[i + 1], t);
      up += w * lerp(high[i], high[i + 1], t);
      deep += w * lerp(seen[i], seen[i + 1], t);
    });
    if (!sum || d >= 2.9 * (r /= sum)) return;
    const q = min(1, d / (2.9 * r)), dome = (1 - q * q) ** 3, shine = dome * up / sum, height = .42 * r * shine;
    const colour = exp(-((d / (1.35 * r)) ** 2)) * smooth(2.8 * r, 1.8 * r, d) * deep / sum;
    out[0] = max(out[0], brown * show * colour);
    out[1] = max(out[1], blood * show * colour * shine);
    out[2] = max(out[2], tint * show * colour);
    out[3] = max(out[3], .001 * raise * show * height);
    out[4] = max(out[4], .11 * raise * show * shine);
    out[5] = max(out[5], .45 * raise * show * shine);
  } };
}

// A web: fine lines that fan out from a feeding vein and fork as they thin out.
function web(chart, centre, size, next, { show, red, blue, fan, dark, brown, sharp }) {
  const paths = [], widths = [], tones = [], frame = chart.scale(centre), open = next() < .7, spread = fan !== undefined ? 1.9 : open ? lerp(1.2, 2.6, next()) : TAU, roots = 6 + floor(7 * next()), facing = fan ?? TAU * next();
  const grow = (x, y, angle, long, wide, tone, depth) => {
    const places = [], own = [], bend = (next() - .5) * .16, seed = floor(1e6 * next()), count = max(3, Math.round(long / 1.2));
    for (let i = 0; i <= count; i++) {
      places.push(chart.at(chart.beside(centre, x, y, frame)));
      own.push(wide * lerp(1, .45, i / count));
      if (i === count) break;
      angle += bend + .62 * noise(i / 1.9, 0, seed);
      x += 1.2 * sin(angle);
      y += 1.2 * cos(angle);
      if (depth < 4 && i > 0 && next() < .24) grow(x, y, angle + (next() < .5 ? -1 : 1) * lerp(.35, 1, next()), (long - 1.2 * i) * lerp(.4, .95, next()), own[i] * .78, tone * lerp(.75, 1.1, next()), depth + 1);
    }
    paths.push({ places });
    widths.push(...own);
    tones.push(...own.map(() => tone));
  };
  for (let k = 0; k < roots; k++) {
    const angle = facing + spread * ((k + next()) / roots - .5) + .2 * (next() - .5), begin = 3.5 * next();
    // Uneven: some reach far, some hardly begin.
    grow(begin * sin(angle), begin * cos(angle), angle, .62 * size * lerp(.25, 1.25, next() ** 1.5), lerp(.12, .42, next() ** 2), lerp(.6, 1.1, next()), 0);
  }
  const { spots, each } = lines(paths, .0032);
  return { spots, sharp, paint(p, n, out, near, texel = 1) {
    let line = 0, haze = 0;
    each(p, n, near, (i, t, d) => {
      // A line thinner than the picture can hold gets wider and as much weaker.
      const own = lerp(widths[i], widths[i + 1], t), wide = max(own, .75 * texel), deep = tones[i] * own / wide;
      line = max(line, deep * exp(-((d / wide) ** 2)));
      haze = max(haze, own * smooth(3, 0, d));
    });
    out[0] = max(out[0], brown * show * line);
    out[1] += dark * show * (1.9 * red * line + .14 * haze);
    out[2] = max(out[2], 1.9 * show * blue * line);
  } };
}

/**
 * Items for `skinLayers`: the varicose and the spider veins of a pair of legs, each
 * from 0 to 1. `skin` holds the melanin of the figure, `soft` how much fat hides.
 */
export function* legVeins(surface, { varicose = 0, spider_veins: spider = 0 }, { seed, skin, soft = 0 }) {
  if (!varicose && !spider) return [];
  const items = [], first = random((seed ^ 0x3a51) >>> 0), worse = first() < .5 ? 'l' : 'r', rest = lerp(.4, .75, first());
  // Melanin lies above the blood and hides its colour, as it does with veins. The gloss
  // of dark skin shows every slope, so the same relief looks taller on it.
  const dark = exp(-.4 * skin.melanin), raise = .8 * max(.35, 1 - .5 * soft) * lerp(1, .6, smooth(.8, 2.2, skin.melanin));
  // Under much of it a web is a fine darker thread.
  const brown = .34 * max(0, skin.melanin - .8);
  for (const side of ['l', 'r']) {
    const chart = yield* chartOf(surface, side), next = random((seed ^ (side === 'l' ? 0x51c3 : 0x9e27)) >>> 0), share = side === worse ? 1 : rest;
    if (!chart) continue;
    const give = (a, b) => a + b * (2 * next() - 1), much = varicose * share, fine = spider * share;
    const trunks = [];
    for (const { radius, rank, from, course } of COURSES) {
      yield;
      // Drawn from the same numbers whether it shows or not, so that a leg gets worse and does not change.
      const own = random(floor(4294967296 * next())), show = smooth(-.04, .24, much - .8 * rank) * min(1, .5 + .6 * much);
      const off = 12 * (2 * own() - 1), knots = course.map(([t, a]) => [t + .025 * (2 * own() - 1), a + off + 9 * (2 * own() - 1)]), root = from !== undefined && trunks[from]?.length && trunks[from];
      if (root) knots[0] = root.reduce((best, p) => hypot(5 * (p[0] - knots[0][0]), (p[1] - knots[0][1]) / 60) < hypot(5 * (best[0] - knots[0][0]), (best[1] - knots[0][1]) / 60) ? p : best);
      const calibre = radius * lerp(.62, 1, much) * lerp(.88, 1.12, own()), path = much ? meander(chart, knots, own, { radius: calibre, wild: lerp(.72, 1, own()) * lerp(.75, 1, much) }) : [];
      trunks.push(path);
      if (show > .02 && path.length > 8) items.push(rope(chart, path, { radius: calibre, show, raise: rank ? .7 * raise : raise, tint: 1.55, blood: .16 * dark, brown: .16 * max(0, skin.melanin - .8), ends: [root ? 0 : 48, 75], next: own }));
    }
    // The saphenous trunks shine through, straight and flat.
    for (const [rank, course] of [[.3, [[.4, 100], [.7, 112], [.96, 122], [1.1, 108], [1.4, 84], [1.7, 72], [1.92, 62]]], [.5, [[1.04, 180], [1.3, 182], [1.55, 186], [1.78, 200], [1.94, 214]]]]) {
      const own = random(floor(4294967296 * next())), show = smooth(0, .4, much - .7 * rank);
      if (show > .02) items.push(rope(chart, meander(chart, course, own, { radius: 6, wild: .16, step: 2 }), { radius: 1.7, show: .5 * show, raise: .3 * raise, tint: 1.05, blood: 0, ends: [40, 40], next: own }));
    }
    // Reticular veins, a loose blue-green net below the skin. They feed the webs.
    const webs = WEBS.map(([t, a]) => [t + give(0, .05), a + give(0, 13), next(), floor(4294967296 * next())]);
    const net = max(fine, .6 * much);
    for (const [k, [t, a, luck, own]] of webs.entries()) {
      if (k % 4 === 0) yield;
      const draw = random(own), show = smooth(-.05, .2, fine - .55 * (.6 * k / webs.length + .4 * luck)) * min(1, .65 + .5 * fine);
      const feed = smooth(0, .3, net - .85 * (.5 * k / webs.length + .5 * draw()));
      if (feed > .02) {
        const down = (draw() < .5 ? -1 : 1) * lerp(.1, .22, draw()), way = 40 * (draw() - .5);
        items.push(rope(chart, meander(chart, [[t, a], [t + .5 * down, a + way + 10 * (draw() - .5)], [t + down, a + .7 * way]], draw, { radius: 2.4, wild: .5 }), { radius: lerp(.75, 1.15, draw()), show: feed, raise: .16 * raise, tint: 1.1, blood: 0, ends: [6, 30], next: draw }));
      }
      if (show < .02) continue;
      // A few webs lie together, one of them larger.
      const size = lerp(20, 52, draw() ** 1.3) * lerp(.7, 1, fine), red = lerp(.75, .4, draw()), chosen = { show, dark, brown, red, blue: lerp(.75, .05, red), sharp: true };
      items.push(web(chart, [t, a], size, draw, chosen));
      for (let i = floor(3 * draw() * fine + .8); i > 0; i--) {
        const angle = TAU * draw(), far = size * lerp(.6, 1, draw());
        items.push(web(chart, chart.beside([t, a], far * sin(angle), far * cos(angle)), size * lerp(.4, .7, draw()), draw, chosen));
      }
    }
    // The crown round the inner ankle bone opens towards the sole.
    const crown = smooth(.35, .95, max(fine, much));
    for (let i = 0; i < 4; i++) {
      const draw = random(floor(4294967296 * next())), red = lerp(.35, .7, draw());
      if (crown > .02 && i < 1 + 3.5 * crown) items.push(web(chart, [1.88 + .02 * draw(), 66 + 24 * i + 8 * draw()], lerp(20, 32, draw()), draw, { show: crown, dark, brown, red, blue: .75 - .5 * red, fan: .9 * (draw() - .5) || .1, sharp: true }));
    }
  }
  return items;
}

/**
 * Typical amounts of `varicose` and `spider_veins` for a picker: how far an average
 * person with these traits has them, not a diagnosis. See docs/veins.md.
 */
export function legVeinsFor({ age, sex, pregnant = false, standing = false, bmi = 24 } = {}) {
  if (finite(age, 'age') < 0 || age > 120) throw new RangeError('Expected age from 0 to 120');
  if (!['female', 'male'].includes(sex)) throw new RangeError('Expected sex as female or male');
  if (finite(bmi, 'bmi') < 10 || bmi > 80) throw new RangeError('Expected bmi from 10 to 80');
  for (const [name, value] of Object.entries({ pregnant, standing })) if (typeof value !== 'boolean') throw new TypeError('Expected ' + name + ' as true or false');
  if (pregnant && sex === 'male') throw new RangeError('Expected sex female with pregnant');
  const years = smooth(14, 82, age), odds = (p, by) => p * by / (1 - p + p * by);
  // Shares of people with trunk varices and with telangiectasias. At the mean age of
  // the Edinburgh sample, about 45, they meet its 32 and 40, 88 and 79 per cent.
  let trunk = min(.75, (sex === 'female' ? .75 : .94) * years), fine = min(.97, (sex === 'female' ? 1.15 : 1.03) * smooth(8, 62, age));
  if (pregnant) [trunk, fine] = [odds(trunk, 1.82), odds(fine, 1.82)];
  if (sex === 'female') trunk = odds(trunk, 1.26 ** ((min(45, bmi) - 24) / 5));
  // Long standing is a likely cause with uneven evidence, so it weighs little.
  if (standing) trunk = odds(trunk, 1.25);
  // Most cases are mild: nine in ten webs are of the first of three grades.
  return { varicose: +(.62 * trunk).toFixed(3), spider_veins: +(.42 * fine).toFixed(3) };
}
