// The form of a nail plate: how it is filed, how thick it is and where its edge
// has broken. Lengths are in the units of a nail bed, close to a millimetre.
import { createRandom, mixSeed } from '../shared/random.mjs';
import { shape as plateShape } from './nails.mjs';

const { max, min, abs, floor, hypot, sin, sqrt, PI } = Math;
export const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// How far the plate runs on under the skin.
const ROOT = 1.1, SIDE = .4;
// What each shape loses of its width towards the end and how soon, and the
// round of its corners: across in units (all the way without a number) and
// along as a multiple of that.
const CUTS = {
  square: { taper: 0, bend: 1, corner: .9, long: 1 },
  round: { taper: .06, bend: 1, long: 1 },
  almond: { taper: .52, bend: 1.8, long: 1.35 },
  coffin: { taper: .52, bend: 1.15, corner: .6, long: 1 },
  stiletto: { taper: .92, bend: 1.12, long: 1.8 },
};

// `u` runs from -1 to 1 between the sides and `y` along the finger. `point`
// gives the way out from the middle line and the height of the plate, `thick`
// how much of it lies below, and `free` where it leaves the skin.
export function nailForm(bed, { length = 0, shape = 'natural', built = false, worn = 0, grown = 0, bitten = 0, broken = 0 } = {}, seed = 1) {
  const plain = plateShape(bed), own = plateShape(bed, length), { root } = plain, { base, edge, half } = bed;
  const from = plain.rim(1), cut = CUTS[shape];
  let { end, rim, wide } = own;
  if (cut) {
    const run = end - from, share = cut.taper * smooth(0, 1.6 * half, run);
    wide = y => own.wide(y) * (1 - share * max(0, min(1, (y - from) / run)) ** cut.bend);
    const tip = wide(end), corner = min(tip, cut.corner ?? tip), long = min(cut.long * corner, .95 * run), last = end;
    rim = u => last - long * (1 - sqrt(max(0, 1 - max(0, 1 + (abs(u) - 1) * tip / corner) ** 2)));
  }
  if (worn) {
    const random = createRandom(seed), filed = rim, bitten = smooth(.5, 1, worn), waves = Array.from({ length: 5 }, (_, k) => [3 + 2.3 * k + random(), 2 * PI * random(), 1 / (1 + .5 * k)]);
    const nicks = Array.from({ length: 1 + Math.round(2 * random()) }, () => [1.7 * random() - .85, .05 + .1 * random(), .5 + .7 * random()]);
    const uneven = u => waves.reduce((sum, [f, p, w]) => sum + w * sin(f * u + p), 0) / 3;
    rim = u => {
      const short = plain.rim(u) - 1.3 - .7 * abs(sin(2.6 * u + waves[0][1])), left = filed(u) + (min(filed(u), short) - filed(u)) * bitten;
      return left - worn * (.3 * (1 + uneven(u)) + nicks.reduce((most, [at, w, deep]) => max(most, deep * (1 - abs(u - at) / w)), 0));
    };
    end = max(...Array.from({ length: 81 }, (_, i) => rim(i / 40 - 1)));
  }
  // Broken and bitten edges follow the edge that is left, each with numbers of its own.
  const seams = [], cracks = [];
  if (broken) rim = breakEdge(rim, plain, { bed, broken, random: createRandom(mixSeed(seed, 41)), seams, cracks });
  if (bitten) rim = biteEdge(rim, plain, { bed, bitten, random: createRandom(mixSeed(seed, 43)) });
  if (broken || bitten) end = max(...Array.from({ length: 81 }, (_, i) => rim(i / 40 - 1)));
  const torn = max(bitten, broken), start = u => root(u) - ROOT, covered = y => 1 - smooth(from - 2.2, from - .6, y);
  const point = (u, y) => {
    const w = wide(y), across = u * w / own.wide(y);
    // The root and the sides run on under the skin.
    const hidden = SIDE * u ** 8 * covered(y);
    let z = own.over(across, y) - .5 * (1 - smooth(0, ROOT, y - start(u))) - .7 * hidden;
    // A built-up nail is thickest over the end of the bed.
    // Its arch closes a little towards the end.
    // A bitten edge is worn thin and lies down on the skin before it.
    if (bitten) z -= .2 * bitten * smooth(2.4, 0, rim(u) - y);
    if (built) z += (1 - across * across) * .7 * smooth(base + grown, max(edge, base + grown + 8), y) * (1 - .6 * smooth(edge - 2, max(edge + 2, end), y)) - .7 * across * across * smooth(edge - 2, edge + 8, y);
    return [w * u + hidden * u, z];
  };
  const thick = y => built ? .5 + .5 * (1 - smooth(edge, max(edge + 4, end), y)) : (bed.thick ?? .35) + .05 * broken;
  // Skin holds the plate up to here.
  const free = u => min(plain.rim(u), rim(u)) - .1 * (edge - base);
  // Under a short plate the skin of the bed runs down to the fingertip and
  // closes the gap behind the edge.
  const fill = length < 2 && !torn ? 1 : 0;
  return { base, end, natural: plain.rim, from, root, start, rim, wide, point, thick, free, hidden: y => SIDE * covered(y), seams, cracks, fill, torn, thin: max(.88 * bitten, .25 * broken) };
}

/** The form that a look gives the nail on one seat of the hand. */
export function formOn({ bed, unit }, look, seed) {
  const millimetre = 1e3 * unit;
  return nailForm(bed, { ...look, length: look.length / millimetre, grown: look.grown / millimetre }, seed);
}

// A natural nail that caught on something: a tear that starts at one side of the
// free edge and runs in uneven steps across the plate, down into the pink on the
// other side. A wide splinter still stands beside the whole side, and a split may run on from there.
function breakEdge(rim, plain, { bed, broken, random, seams, cracks }) {
  const way = random() < .5 ? -1 : 1, from = -.72 + .25 * random(), p = 6 * random(), q = 6 * random();
  // Where the short side ends, measured from the end of the bed.
  const lost = min(.6 * (bed.edge - bed.base), 3.8 + 1.8 * random()) * broken, deep = lost;
  const steps = Array.from({ length: 3 }, (_, k) => [from + (k + .2 + .5 * random()) * (.92 - from) / 3, .5 + random()]), sum = steps.reduce((all, [, w]) => all + w, 0);
  // Along the fibres it breaks steeply, across them it runs slanting.
  const tear = t => {
    const s = max(0, (t - from) / (1 - from)), step = steps.reduce((all, [at, w]) => all + w * smooth(at - .07, at + .07, t), 0) / sum;
    return deep * (.3 * s + .7 * step) + broken * smooth(0, .15, s) * (.12 * sin(13 * t + p) + .07 * sin(31 * t + q));
  };
  // The splinter: a wide, flat strip of the plate that broke off slanting, further out.
  const at = from, wide = steps[0][0] - from + .3 + .15 * random(), long = (1.1 + .6 * random()) * broken;
  const strip = t => {
    const a = (t - at) / wide;
    return a > 0 && a < 1 ? long * smooth(0, .12, a) * smooth(1, .72, a) + .05 * broken * sin(40 * a + q) * smooth(0, .2, a) * smooth(1, .8, a) : 0;
  };
  for (const t of [from, ...[0, .06, .12, .4, .72, .8, .86, .92, 1].map(a => at + a * wide), ...steps.flatMap(([x]) => [x - .07, x, x + .07])]) seams.push(way * t);
  if (random() < .7) {
    const t = at + wide;
    cracks.push({ u: way * t, lean: .5 * (random() - .5), deep: tear(t), long: 1.2 + 1.6 * random() * broken });
  }
  // What still stands ends about where the finger does.
  return u => {
    const left = rim(u) + broken * (min(rim(u), plain.rim(u) + .3) - rim(u));
    return left - max(0, tear(way * u) - strip(way * u));
  };
}

// Bitten back past the end of the bed to a short, wide plate: nearly straight
// across, with the shallow scallops that teeth leave. No two are as short.
function biteEdge(rim, plain, { bed, bitten, random }) {
  const lost = min(.48 * (bed.edge - bed.base), .7 + bitten * (2 + 3.6 * random())), slant = 1.3 * (random() - .5) * bitten, p = 6 * random();
  const bites = Array.from({ length: 2 + floor(3 * random()) }, () => [1.8 * random() - .9, .35 + .35 * random(), (.3 + .55 * random()) * (.4 + .6 * bitten)]);
  return u => {
    const flat = plain.rim(u) + (.24 * u * u + .2 * u ** 6) * bed.half - lost + slant * u, bite = bites.reduce((most, [at, wide, deep]) => max(most, deep * max(0, 1 - ((u - at) / wide) ** 2) ** 2), 0);
    return min(rim(u), flat - bite - .07 * sin(8 * u + p) * sin(3 * u + 2 * p));
  };
}

// The plate laid flat, in millimetres: X from the middle line, Y from the
// cuticle. Lengths are true along the middle. `at(u, y)` finds the place of a point of the plate
// and `back(Y)` the points along one row of a picture.
export function flatten({ base, end, point }, millimetre, rows = 32, columns = 32) {
  const first = base - 1.5, step = (end - first) / rows, down = new Float64Array(rows + 1), across = [], ahead = [], lines = [], wide = 2 * columns;
  for (let j = 0; j <= rows; j++) {
    const y = first + j * step, line = Array.from({ length: wide + 1 }, (_, i) => point(i / columns - 1, y)), next = Array.from({ length: wide + 1 }, (_, i) => point(i / columns - 1, y + .1));
    const X = new Float64Array(wide + 1), Y = new Float64Array(wide + 1);
    // A cut straight across a sloping arch is not square to it, so on the flat
    // it bends. Each step along it keeps its length and its angle with the finger.
    const go = (i, k) => {
      const dx = line[k][0] - line[i][0], slope = (line[k][1] - line[i][1]) / dx, up = .5 * [i, k].reduce((sum, m) => sum + (next[m][1] - line[m][1] - slope * (next[m][0] - line[m][0])) / .1, 0);
      const along = slope * up / hypot(1, up);
      X[k] = X[i] + millimetre * dx * sqrt(1 + slope * slope - along * along);
      Y[k] = Y[i] + millimetre * dx * along;
    };
    for (let i = columns; i < wide; i++) go(i, i + 1);
    for (let i = columns; i > 0; i--) go(i, i - 1);
    across.push(X);
    ahead.push(Y);
    lines.push(line);
    if (j) down[j] = down[j - 1] + millimetre * hypot(step, point(0, y)[1] - point(0, y - step)[1]);
  }
  // A plate that bends both ways cannot lie flat: beside the middle the way along
  // it grows. Taking some of that across as well shares the error between small
  // circles at the side and one that fills the nail.
  const plain = across.map(X => X.slice());
  for (let j = 0; j <= rows; j++) {
    const a = max(0, j - 1), b = min(rows, j + 1), stretch = i => {
      const [x, z] = lines[a][i], [p, q] = lines[b][i], laid = hypot(plain[b][i] - plain[a][i], down[b] + ahead[b][i] - down[a] - ahead[a][i]);
      return .75 + .25 * max(.9, min(1.1, laid / (millimetre * hypot(p - x, (b - a) * step, q - z))));
    };
    for (const way of [1, -1]) for (let i = columns, last = stretch(i); i + way >= 0 && i + way <= wide; i += way) {
      const next = stretch(i + way);
      across[j][i + way] = across[j][i] + .5 * (last + next) * (plain[j][i + way] - plain[j][i]);
      last = next;
    }
  }
  const place = (x, n) => { const i = max(0, min(n - 1, floor(x))); return [i, x - i]; };
  const row = (table, y) => {
    const [j, b] = place((y - first) / step, rows), one = table[j], two = table[j + 1];
    return i => one[i] + b * (two[i] - one[i]);
  };
  const long = y => { const [j, b] = place((y - first) / step, rows); return down[j] + b * (down[j + 1] - down[j]); };
  const zero = long(base);
  const at = (u, y) => {
    const [i, a] = place((u + 1) * columns, wide), [x, up] = [across, ahead].map(table => { const of = row(table, y); return of(i) + a * (of(i + 1) - of(i)); });
    return [x, long(y) - zero + up];
  };
  const back = Y => {
    let j = 0, i = 0;
    while (j < rows - 1 && down[j + 1] < Y + zero) j++;
    const rate = step / (down[j + 1] - down[j]), y = first + step * j + rate * (Y + zero - down[j]), x = row(across, y), up = row(ahead, y);
    // The point at X, as [u, y].
    return { y, left: x(0), right: x(wide), find(X, out) {
      out[1] = y;
      // The point lies behind the row where the row bends forward, and a filed
      // plate is wider there.
      for (let again = 0, here = x, bend = up; again < 3; again++, here = row(across, out[1]), bend = row(ahead, out[1])) {
        while (i < wide - 1 && here(i + 1) < X) i++;
        while (i > 0 && here(i) > X) i--;
        const a = max(0, min(1, (X - here(i)) / (here(i + 1) - here(i))));
        out[0] = (i + a) / columns - 1;
        out[1] = y - rate * (bend(i) + a * (bend(i + 1) - bend(i)));
      }
    } };
  };
  const left = min(...across.map(X => X[0])), right = max(...across.map(X => X[wide]));
  return { at, back, left, right, width: right - left, length: long(end) - zero };
}

// One plate as rows of points from the root to the free edge, closed below
// where it stands free. Points are in the frame of the bed, `flat` holds their
// place on the plate laid flat, and `below` marks the underside.
export function plateMesh(bed, form, flat, { across: columns, along, free }) {
  const points = [], places = [], below = [], index = [], rows = along + free;
  const add = (x, y, z, place, under = false) => { points.push([bed.centre + x, y, z]); places.push(place); below.push(under); return points.length - 1; };
  // A split and the ends of a tear need columns of their own.
  const us = Array.from({ length: columns }, (_, c) => sin(PI * (c / (columns - 1) - .5))), sharp = form.seams.filter(u => abs(u) < .98);
  for (const u of sharp) if (us.every(other => abs(u - other) > 1e-4)) us.push(u);
  if (sharp.length) us.sort((a, b) => a - b);
  const across = us.length;
  const height = (u, r) => {
    const a = form.start(u), b = form.free(u), c = form.rim(u);
    return r <= along ? a + (b - a) * r / along : b + (c - b) * (r - along) / free;
  };
  for (let r = 0; r <= rows; r++) for (const u of us) {
    const y = height(u, r), [x, z] = form.point(u, y);
    add(x, y, z, flat.at(u, y));
  }
  const quad = (a, b, c, d) => index.push(a, b, c, a, c, d);
  for (let r = 0; r < rows; r++) for (let c = 0; c + 1 < across; c++) quad(r * across + c, r * across + c + 1, (r + 1) * across + c + 1, (r + 1) * across + c);
  // The underside, a little narrower, runs back into the finger.
  const under = (r, c) => {
    const u = us[c], y = height(u, r), [x, z] = form.point(u, y);
    // A bitten plate thins out to nothing at its edge, a broken one keeps most of its body.
    const thin = 1 - form.thin * smooth(0, 1, (r - along) / free);
    const filled = form.fill ? min(3, max(0, 6 * (height(u, rows) - y - .1))) : .3 * (r === along);
    return [(1 - .03 * thin) * x, y - .06 * thin, z - form.thick(y) * thin - filled];
  };
  const lower = points.length;
  for (let r = along; r <= rows; r++) for (let c = 0; c < across; c++) add(...under(r, c), flat.at(us[c], height(us[c], r)), true);
  for (let r = 0; r < free; r++) for (let c = 0; c + 1 < across; c++) {
    const a = lower + r * across + c;
    quad(a, a + across, a + across + 1, a + 1);
  }
  // The edge all round takes its colour from the top.
  const loop = [...Array.from({ length: free }, (_, k) => [along + k, 0]), ...us.map((_, c) => [rows, c]), ...Array.from({ length: free }, (_, k) => [rows - 1 - k, across - 1])];
  const rim = loop.map(([r, c]) => add(...under(r, c), places[r * across + c]));
  // The face of a torn plate stays flat up to its thin edge.
  const upper = form.torn ? loop.map(([r, c]) => add(points[r * across + c][0] - bed.centre, points[r * across + c][1], points[r * across + c][2], places[r * across + c])) : [];
  for (let k = 0; k + 1 < loop.length; k++) {
    const [a, b] = form.torn ? [upper[k], upper[k + 1]] : [loop[k], loop[k + 1]].map(([r, c]) => r * across + c);
    quad(a, b, rim[k + 1], rim[k]);
  }
  return { points, places, below, index };
}
