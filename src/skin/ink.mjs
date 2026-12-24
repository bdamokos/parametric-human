// Tattoos: ink in the dermis, under the pigment, pores and shine of the skin.
//
// A drawing becomes a grid in millimetres that holds how much of each cell the
// ink covers and the light that comes back from it, already multiplied by the
// cover. Years and a laser change that grid. A place on the body gets its ink
// from the way over the skin, so a drawing keeps its size around a limb.
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, Vector3 } from 'three';
import { expectOptions } from '../shared/options.mjs';
import { smooth } from './chart.mjs';
import { exit } from './layers.mjs';
import { flatten } from './marks.mjs';
import { frameAt, middlePlaces, pairedPlaces } from './places.mjs';
import { INKS, tattooArt } from './tattoo-art.mjs';

const { abs, atan2, ceil, exp, floor, hypot, max, min, PI, round, sqrt } = Math;
const CELL = .12, MOST = 9e5; // millimetres to a cell, and the most cells of one drawing
const FAR = 35;               // millimetres from which a tattoo shows on a coarse body
const clamp = x => max(0, min(1, x));
const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;

const hash = (x, y, seed) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ h >>> 13, 1103515245);
  return ((h ^ h >>> 16) >>> 0) / 4294967296;
};
// Smooth noise from -1 to 1.
function noise(x, y, seed) {
  const a = floor(x), b = floor(y), u = smooth(0, 1, x - a), v = smooth(0, 1, y - b), at = (i, j) => hash(a + i, b + j, seed);
  return 2 * ((at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v) - 1;
}

/** Linear light from a full cover of an ink: a name or #rrggbb. */
function inkColour(ink = 'black') {
  if (Object.hasOwn(INKS, ink)) return INKS[ink];
  if (!/^#[0-9a-f]{6}$/i.test(ink)) throw new RangeError('Unknown ink ' + ink + ', not #rrggbb or one of ' + Object.keys(INKS).join(', '));
  // No ink is blacker than carbon under a little skin.
  return [1, 3, 5].map(i => max(.012, linear(parseInt(ink.slice(i, i + 2), 16) / 255)));
}

const RANGE = { size: [5, 400], turn: [-360, 360], years: [0, 80], removal: [0, 1] };
/** Check one entry of `skin.tattoos` and complete it. */
export function skinTattoo(given, i) {
  const name = 'skin.tattoos[' + i + ']';
  if (given === null || typeof given !== 'object') throw new TypeError('Expected ' + name + ' as an object');
  expectOptions(given, ['art', 'at', 'side', 'size', 'shift', 'turn', 'years', 'removal', 'ink', 'wrap'], 'field of ' + name);
  const { art, at = 'forearm', side = null, shift = [0, 0], ink = null, wrap } = given;
  if (typeof art === 'string' ? !Object.hasOwn(tattooArt, art) : !art?.image && !Array.isArray(art?.shapes)) throw new RangeError(name + '.art is not a drawing or one of ' + Object.keys(tattooArt).join(', '));
  const drawing = typeof art === 'string' ? tattooArt[art] : art;
  if (drawing.image) {
    const { data, width, height } = drawing.image;
    if (!(width > 0 && height > 0) || data?.length !== 4 * width * height) throw new RangeError('Expected ' + name + '.art.image as RGBA data with its width and height');
  } else if (!Array.isArray(drawing.size) || drawing.size.length !== 2 || !drawing.size.every(x => x > 0 && x <= 400)) throw new RangeError('Expected ' + name + '.art.size as two lengths in millimetres');
  if (![...middlePlaces, ...pairedPlaces].includes(at)) throw new RangeError(name + '.at is ' + at + ', not one of ' + [...middlePlaces, ...pairedPlaces].join(', '));
  if (side !== null && side !== 'left' && side !== 'right') throw new RangeError(name + '.side is ' + side + ', not one of left, right');
  if (side && middlePlaces.includes(at)) throw new RangeError(name + '.side has no meaning at ' + at + ', which lies in the middle');
  if (!Array.isArray(shift) || shift.length !== 2 || !shift.every(x => Number.isFinite(x) && abs(x) <= 200)) throw new RangeError('Expected ' + name + '.shift as two distances in millimetres');
  if (ink !== null) inkColour(ink);
  const tattoo = { art, at, side: pairedPlaces.includes(at) ? side ?? 'left' : null, shift, ink, size: drawing.size ? max(...drawing.size) : 60, turn: 0, years: 3, removal: 0, wrap: wrap ?? !!drawing.wrap };
  if (tattoo.wrap && drawing.size) tattoo.size = drawing.size[1];
  if (typeof tattoo.wrap !== 'boolean') throw new TypeError('Expected ' + name + '.wrap as true or false');
  for (const [key, [low, high]] of Object.entries(RANGE)) if (given[key] !== undefined) {
    if (!Number.isFinite(given[key]) || given[key] < low || given[key] > high) throw new RangeError('Expected ' + name + '.' + key + ' from ' + low + ' to ' + high);
    tattoo[key] = given[key];
  }
  if (tattoo.wrap && !limbOf(at)) throw new RangeError(name + '.wrap needs a place on an arm or a leg, not ' + at);
  return tattoo;
}

/** Tattoos are for adults. */
export function expectAdult(tattoos, stage, age) {
  if (!tattoos.length) return;
  if (stage !== 'adult') throw new RangeError('Tattoos are for adult figures');
  if (age !== undefined && age < 18) throw new RangeError('Tattoos are for adult figures, not at the age of ' + age);
}
export const farTattoo = ({ size, wrap }) => wrap || size >= FAR;

// ---------------------------------------------------------------- Drawing

// A smooth curve through the points, closed or open (Catmull-Rom).
function curve(points, closed, step) {
  const n = points.length, out = [], at = i => points[closed ? (i + n) % n : max(0, min(n - 1, i))];
  if (n < 3) return points.map((p, i) => [...p, i / max(1, n - 1)]);
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], parts = max(2, min(40, ceil(hypot(c[0] - b[0], c[1] - b[1]) / step)));
    for (let k = 0; k < parts; k++) {
      const t = k / parts, u = [0, 1].map(j => b[j] + .5 * t * (c[j] - a[j] + t * (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j] + t * (3 * (b[j] - c[j]) + d[j] - a[j]))));
      out.push([...u, (i + t) / last]);
    }
  }
  if (!closed) out.push([...points[n - 1], 1]);
  return out;
}
const along = (list, t) => {
  if (!Array.isArray(list)) return list;
  const x = t * (list.length - 1), i = min(list.length - 2, floor(x));
  return list.length < 2 ? list[0] : list[i] + (list[i + 1] - list[i]) * (x - i);
};

/**
 * Draw art at a size in millimetres: `{ w, h, cell, data }` with red, green,
 * blue and cover for each cell, colour times cover. Row 0 lies at the bottom.
 * `wrap` art repeats to the sides, and has no margin there.
 */
export function drawArt(art, { size, wrap = false, ink = null } = {}) {
  const drawing = typeof art === 'string' ? tattooArt[art] : art, { image } = drawing, [W, H] = image ? [image.width, image.height] : drawing.size;
  // Room at the edge for ink that spreads.
  const scale = size / (wrap ? H : max(W, H)), wide = W * scale, high = H * scale, margin = 3, mx = wrap ? 0 : margin;
  const cell = max(CELL, sqrt((wide + 2 * mx) * (high + 2 * margin) / MOST)), w = round((wide + 2 * mx) / cell), h = round((high + 2 * margin) / cell), data = new Float32Array(4 * w * h), own = ink && inkColour(ink);
  const toX = x => (x + W / 2) * scale / cell * (wrap ? w * cell / wide : 1) + mx / cell - .5, toY = y => (y + H / 2) * scale / cell + margin / cell - .5;
  const grid = { w, h, cell, wrap, data }, cover = new Float32Array(w * h);
  if (image) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = ((i + .5) * cell - mx) / scale - .5, y = H - ((j + .5) * cell - margin) / scale - .5, a = floor(x), b = floor(y);
      if (x < -.5 || y < -.5 || x > W - .5 || y > H - .5) continue;
      for (const [p, q, s] of [[a, b, (1 - x + a) * (1 - y + b)], [a + 1, b, (x - a) * (1 - y + b)], [a, b + 1, (1 - x + a) * (y - b)], [a + 1, b + 1, (x - a) * (y - b)]]) {
        const from = 4 * (max(0, min(H - 1, q)) * W + max(0, min(W - 1, p))), much = s * image.data[from + 3] / 255;
        for (let c = 0; c < 3; c++) data[4 * (j * w + i) + c] += much * (own ? own[c] : max(.012, linear(image.data[from + c] / 255)));
        data[4 * (j * w + i) + 3] += much;
      }
    }
    return grid;
  }
  drawing.shapes.forEach((shape, id) => {
    let box = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (x, y, r) => { box = [min(box[0], x - r), min(box[1], y - r), max(box[2], x + r), max(box[3], y + r)]; };
    const put = (i, j, much) => {
      if (j < 0 || j >= h || much <= 0) return;
      if (wrap) i = (i % w + w) % w;
      else if (i < 0 || i >= w) return;
      cover[j * w + i] = max(cover[j * w + i], much);
    };
    const { line, circle, fill, r, closed } = shape, step = .5;
    if (line || (circle && shape.width)) {
      const points = circle ? Array.from({ length: 73 }, (_, i) => [circle[0] + r * Math.cos(i * PI / 36), circle[1] + r * Math.sin(i * PI / 36), i / 72]) : shape.sharp ? line.map((p, i) => [...p, i / (line.length - 1)]) : curve(line, closed, step);
      if (closed && !circle) points.push([...points[0].slice(0, 2), 1]);
      for (let k = 1; k < points.length; k++) {
        const [a, b] = [points[k - 1], points[k]], ax = toX(a[0]), ay = toY(a[1]), bx = toX(b[0]) - ax, by = toY(b[1]) - ay, long = bx * bx + by * by || 1e-9;
        const ra = .5 * along(shape.width ?? .4, a[2]) * scale / cell, rb = .5 * along(shape.width ?? .4, b[2]) * scale / cell, reach = max(ra, rb) + 1;
        grow(ax, ay, reach);
        grow(ax + bx, ay + by, reach);
        for (let j = floor(min(ay, ay + by) - reach); j <= max(ay, ay + by) + reach; j++) for (let i = floor(min(ax, ax + bx) - reach); i <= max(ax, ax + bx) + reach; i++) {
          const t = clamp(((i - ax) * bx + (j - ay) * by) / long), wide = ra + (rb - ra) * t;
          // A line thinner than a cell covers a part of it.
          put(i, j, clamp(wide + .5 - hypot(i - ax - t * bx, j - ay - t * by)) * min(1, 2 * wide));
        }
      }
    } else if (circle) {
      const x = toX(circle[0]), y = toY(circle[1]), reach = r * scale / cell;
      grow(x, y, reach + 1);
      for (let j = floor(y - reach - 1); j <= y + reach + 1; j++) for (let i = floor(x - reach - 1); i <= x + reach + 1; i++) put(i, j, clamp(reach + .5 - hypot(i - x, j - y)));
    } else {
      const points = (shape.sharp ? fill : curve(fill, true, step)).map(([x, y]) => [toX(x), toY(y)]), rows = 4;
      for (const [x, y] of points) grow(x, y, 1);
      const sum = new Float32Array(ceil(box[2]) - floor(box[0]) + 3), left = floor(box[0]);
      for (let j = floor(box[1]); j <= box[3]; j++) {
        sum.fill(0);
        for (let s = 0; s < rows; s++) {
          const y = j - .5 + (s + .5) / rows, cuts = [];
          for (let k = 0; k < points.length; k++) {
            const [a, b] = [points[k], points[(k + 1) % points.length]];
            if (a[1] <= y !== b[1] <= y) cuts.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
          }
          cuts.sort((a, b) => a - b);
          for (let k = 0; k + 1 < cuts.length; k += 2) for (let i = floor(cuts[k] + .5); i <= cuts[k + 1] + .5; i++) sum[i - left] += max(0, min(i + .5, cuts[k + 1]) - max(i - .5, cuts[k])) / rows;
        }
        for (let i = 0; i < sum.length; i++) if (sum[i]) put(i + left, j, min(1, sum[i]));
      }
    }
    // Ink goes over what is there. `clear` keeps the skin free, as a tattooist leaves a gap.
    const colour = own ?? inkColour(shape.ink), { shade } = shape, from = shade?.from, way = shade && [shade.to[0] - from[0], shade.to[1] - from[1]], span = shade && way[0] ** 2 + way[1] ** 2;
    const pitch = shade && (shade.grain === 'dots' ? .85 : .42);
    for (let j = max(0, floor(box[1])); j <= min(h - 1, ceil(box[3])); j++) for (let k = floor(box[0]); k <= ceil(box[2]); k++) {
      const i = wrap ? (k % w + w) % w : k, o = j * w + i;
      if (i < 0 || i >= w || !cover[o]) continue;
      let much = cover[o] * (shape.opacity ?? 1);
      cover[o] = 0;
      if (shade) {
        const x = ((k + .5) * cell - mx) / scale - W / 2, y = ((j + .5) * cell - margin) / scale - H / 2, t = clamp(((x - from[0]) * way[0] + (y - from[1]) * way[1]) / span), tone = shade.dense[0] + (shade.dense[1] - shade.dense[0]) * t;
        if (shade.grain === 'smooth') much *= tone;
        else {
          // A needle that lifts off leaves dots, close together where it is slow.
          const a = x * scale / pitch, b = y * scale / pitch;
          let dot = 0;
          for (let q = floor(b) - 1; q <= floor(b) + 1; q++) for (let p = floor(a) - 1; p <= floor(a) + 1; p++) {
            const far = hypot(a - p - .5 - .7 * (hash(p, q, id) - .5), b - q - .5 - .7 * (hash(p, q, id + 77) - .5)) * pitch, size = pitch * .72 * sqrt(tone) * (.75 + .5 * hash(p, q, id + 31));
            dot = max(dot, clamp((size - far) / cell + .5) * min(1, 6 * tone));
          }
          much *= dot;
        }
      }
      for (let c = 0; c < 4; c++) data[4 * o + c] = data[4 * o + c] * (1 - much) + (shape.clear ? 0 : c < 3 ? colour[c] * much : much);
    }
  });
  return grid;
}

// ------------------------------------------------------------------ Years

// Blur four values a cell. Ink leaves over the outer edge only.
function blur({ w, h, wrap }, data, sigma) {
  const reach = ceil(3 * sigma), weights = Array.from({ length: 2 * reach + 1 }, (_, i) => exp(-.5 * ((i - reach) / max(sigma, .05)) ** 2)), sum = weights.reduce((a, b) => a + b);
  const pass = (from, n, lines, stride, other, round) => {
    const out = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < n; i++) {
      const o = 4 * (l * other + i * stride);
      if (!from[o + 3] && !from[o] && !from[o + 1]) continue;
      for (let k = -reach; k <= reach; k++) {
        const j = round ? (i + k + n) % n : i + k;
        if (j < 0 || j >= n) continue;
        const to = 4 * (l * other + j * stride), s = weights[k + reach] / sum;
        for (let c = 0; c < 4; c++) out[to + c] += s * from[o + c];
      }
    }
    return out;
  };
  return pass(pass(data, w, h, 1, w, wrap), h, w, w, 1, false);
}

/** How far ink has spread after some years, as the sigma of a blur in millimetres. */
export const spreadOf = years => .03 + .05 * min(1, years) + .0125 * years;

/**
 * The drawing after some years. Cells of the dermis that hold the ink die, and
 * others take it up again a little further on (Baranska et al. 2018, J Exp Med
 * 215:1115), so lines widen and gaps close. How many millimetres that makes in a
 * year, and how much gets lost, is our choice by eye: nobody has measured it.
 */
export function ageInk(grid, years, seed = 0) {
  const { w, h, cell, data } = grid, soft = new Float32Array(data.length), firm = new Float32Array(data.length), sigma = spreadOf(years) / cell, near = blur(grid, data, .6 / cell);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = 4 * (j * w + i), a = data[o + 3];
    if (!a) continue;
    const x = i * cell, y = j * cell, light = clamp(2.4 * max(data[o], data[o + 1], data[o + 2]) / a - .04), some = noise(x / 9, y / 9, seed + 1);
    // Colours go first, black stays longest.
    const kept = 1 - .45 * ((1 - light) * .6 * (1 - exp(-years / 28)) + light * (1 - exp(-years / 13))) * (.85 + .15 * noise(x / 5, y / 5, seed + 2));
    // Heavy lines hold more ink that can wander.
    const share = clamp(.15 + .6 * near[o + 3] + .35 * some);
    for (let c = 0; c < 4; c++) {
      soft[o + c] = data[o + c] * kept * share;
      firm[o + c] = data[o + c] * kept * (1 - share);
    }
  }
  const wide = blur(grid, soft, 1.35 * sigma), fine = blur(grid, firm, .75 * sigma);
  for (let i = 0; i < wide.length; i++) wide[i] += fine[i];
  return { ...grid, data: wide };
}

/**
 * The drawing after laser sessions. Dense ink lasts longest, black goes first,
 * then green and blue, then yellow and white, and the round spots of the laser
 * leave patches.
 */
export function clearInk(grid, removal, seed = 0) {
  if (!removal) return grid;
  const { w, h, cell, data } = grid, out = new Float32Array(data.length), near = blur(grid, data, .7 / cell);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = 4 * (j * w + i), a = data[o + 3];
    if (!a) continue;
    const x = i * cell, y = j * cell, [r, g, b] = [0, 1, 2].map(c => data[o + c] / a), hue = .12 * smooth(.02, .12, max(g, b) - r) + .22 * smooth(.2, .5, g);
    const patchy = .15 * noise(x / 9, y / 9, seed + 11) + .13 * noise(x / 3, y / 3, seed + 12), row = floor(y / 3.6), spot = hypot((x / 4 + .5 * (row & 1)) % 1 - .5, (y / 3.6) % 1 - .5);
    const lasts = min(.97, max(.12, .34 + .42 * smooth(.08, .62, near[o + 3]) + hue + patchy + .025 * smooth(.35, .55, spot))), kept = max(0, 1 - (removal / lasts) ** 2.2);
    for (let c = 0; c < 4; c++) out[o + c] = data[o + c] * kept;
  }
  return { ...grid, data: out };
}

// The thin skin over the ink sends back a little light, blue most of all. More
// of the ink of an old tattoo lies deep.
const VEIL = [.018, .028, .038], OLD = [.04, .08, .098];
function veiled({ data, ...grid }, years) {
  const t = 1 - exp(-years / 22), out = data.slice();
  for (let o = 0; o < out.length; o += 4) for (let c = 0; c < 3; c++) out[o + c] += out[o + 3] * (VEIL[c] + (OLD[c] - VEIL[c]) * t);
  return { ...grid, data: out };
}

// -------------------------------------------------------------- Placement

const LIMB = { shoulder: 'arm', upper_arm: 'arm', elbow: 'fore', elbow_fold: 'fore', forearm: 'fore', inner_forearm: 'fore', wrist: 'fore', inner_wrist: 'fore', thigh: 'thigh', knee: 'thigh', knee_fold: 'thigh', shin: 'calf', calf: 'calf', ankle: 'calf' };
const BONES = { arm: ['upperarm', 'lowerarm', 'upperarm|lowerarm'], fore: ['lowerarm', 'hand', 'upperarm|lowerarm|hand'], thigh: ['thigh', 'calf', 'thigh|calf'], calf: ['calf', 'foot', 'thigh|calf|foot'] };
const limbOf = at => LIMB[at] ?? null;

// Around a limb: the outline of the skin at a few heights, and the way along it
// from the middle of the drawing.
const AROUND = 72;
function around(surface, frame, at, side, high) {
  const [from, to, skin] = BONES[limbOf(at)], start = surface.joints.get(from + '_' + side), end = surface.joints.get(to + '_' + side);
  if (!start || !end) return null;
  const up = start.clone().sub(end).normalize(), faces = surface.held(new RegExp(`^(${skin})(_.*)?_${side}$`)), out = frame.n.clone().addScaledVector(up, -frame.n.dot(up)).normalize(), right = up.clone().cross(out);
  const level = frame.point.clone().sub(start).dot(up), rows = 9, reach = .0005 * high + .006, radius = [], way = [], total = [];
  for (let k = 0; k < rows; k++) {
    const middle = start.clone().addScaledVector(up, level + reach * (2 * k / (rows - 1) - 1)), r = [];
    for (let i = 0; i < AROUND; i++) {
      const angle = 2 * PI * i / AROUND, ray = out.clone().multiplyScalar(Math.cos(angle)).addScaledVector(right, Math.sin(angle)), hit = exit(surface, faces, middle, ray);
      r.push(hit ? hit.distanceTo(middle) : null);
    }
    // A ray through a gap in the skin takes its neighbour's length.
    const known = r.find(Boolean) ?? radius.at(-1)?.[0] ?? .04;
    for (let i = 0; i < AROUND; i++) r[i] ??= r[i - 1] ?? known;
    const s = [0];
    for (let i = 0; i < AROUND; i++) {
      const a = r[i], b = r[(i + 1) % AROUND];
      s.push(s[i] + 1000 * sqrt(a * a + b * b - 2 * a * b * Math.cos(2 * PI / AROUND)));
    }
    radius.push(r);
    way.push(s);
    total.push(s[AROUND]);
  }
  const d = new Vector3();
  /** Millimetres round the limb and up it, the whole way round, or null off this limb. */
  const map = (p, n) => {
    d.set(p[0], p[1], p[2]).sub(start);
    const y = d.dot(up) - level, a = d.dot(right), b = d.dot(out), far = hypot(a, b);
    if (abs(y) > reach || far > .16) return null;
    const row = (y / reach + 1) / 2 * (rows - 1), k = min(rows - 2, floor(row)), t = row - k, turn = (atan2(a, b) / (2 * PI) + 1) % 1 * AROUND, i = min(AROUND - 1, floor(turn)), s = turn - i;
    const read = list => (1 - t) * ((1 - s) * list[k][i] + s * list[k][(i + 1) % list[k].length]) + t * ((1 - s) * list[k + 1][i] + s * list[k + 1][(i + 1) % list[k + 1].length]);
    // Another limb, or the trunk beside the arm, is another place.
    if (abs(far - read(radius)) > .012 || (n && n[0] * (a * right.x + b * out.x) + n[1] * (a * right.y + b * out.y) + n[2] * (a * right.z + b * out.z) < 0)) return null;
    const whole = (1 - t) * total[k] + t * total[k + 1], x = read(way);
    return [x > whole / 2 ? x - whole : x, 1000 * y, whole];
  };
  return { map, girth: total[rows >> 1], faces };
}

/** Where a tattoo lies: `map(point, normal)` gives millimetres in the drawing, or null. */
export function placeInk(surface, tattoo, [wide, high]) {
  const { at, side, shift, turn, wrap } = tattoo, frame = frameAt(surface, side ? at + '_' + side[0] : at, { shift });
  if (!frame) return null;
  const c = Math.cos(turn * PI / 180), s = Math.sin(turn * PI / 180), reach = .5 * hypot(wide, high) + 2, tall = wrap ? high : 2 * reach;
  const round = limbOf(at) && around(surface, frame, at, side[0], tall);
  if (round) {
    const { map, girth, faces } = round;
    // A band closes with whole repeats of its drawing.
    const times = wrap ? max(1, Math.round(girth / wide)) : 1;
    return { frame, faces, girth, map: wrap ? (p, n) => {
      const q = map(p, n);
      return q && [q[0] / q[2] * times * wide, q[1]];
    } : (p, n) => {
      const q = map(p, n);
      return q && [c * q[0] + s * q[1], c * q[1] - s * q[0]];
    } };
  }
  if (wrap) return null;
  return { frame, faces: null, map: (p, n) => {
    const q = flatten(frame, p, n, .1, 1.1 * reach);
    return q && [c * q[0] + s * q[1], c * q[1] - s * q[0]];
  } };
}

// Side by side until a band goes round any limb, so that its repeats don't age alike.
function repeated(grid) {
  if (!grid.wrap) return grid;
  const { w, h, cell, data } = grid, times = ceil(min(350 / (w * cell), 2 * MOST / (w * h))), out = new Float32Array(4 * times * w * h);
  for (let j = 0; j < h; j++) for (let k = 0; k < times; k++) out.set(data.subarray(4 * j * w, 4 * (j + 1) * w), 4 * (j * times + k) * w);
  return { ...grid, w: times * w, tile: w * cell, data: out };
}

/** Prepare the drawings of a person once, for every mesh and level. */
export function drawTattoos(tattoos, seed) {
  return tattoos.map((tattoo, i) => {
    const own = (seed + 104729 * (i + 1)) >>> 0, fresh = repeated(drawArt(tattoo.art, tattoo)), aged = ageInk(fresh, tattoo.years, own);
    return { tattoo, seed: own, grid: veiled(clearInk(aged, tattoo.removal, own), tattoo.years), shape: tattoo.removal ? blur(fresh, fresh.data, .5 / fresh.cell) : fresh.data };
  });
}

// Read a drawing between its cells. `out` gets four values; false when outside.
function sample({ w, h, cell, wrap }, data, x, y, out) {
  const i0 = x / cell + w / 2 - .5, j0 = y / cell + h / 2 - .5, i = floor(i0), j = floor(j0), a = i0 - i, b = j0 - j;
  if (j < 0 || j >= h - 1 || (!wrap && (i < 0 || i >= w - 1))) return false;
  const l = wrap ? (i % w + w) % w : i, r = wrap ? (l + 1) % w : i + 1, p = 4 * (j * w + l), q = 4 * (j * w + r), up = 4 * w;
  for (let c = 0; c < 4; c++) out[c] = (1 - b) * ((1 - a) * data[p + c] + a * data[q + c]) + b * ((1 - a) * data[p + up + c] + a * data[q + up + c]);
  return true;
}

/**
 * Items for `layering`: `ink` with colour and cover, one drawing over another,
 * and `marks` with what the needle or the laser does to the skin itself.
 * `soften(size)` first rounds off what is finer than a texel of that size in UV.
 */
export function paintTattoos(surface, drawn, { melanin }) {
  const ink = [], marks = [], fit = [], { points, normals, uv, index } = surface, v = new Float64Array(4);
  for (const { tattoo, grid, shape } of drawn) {
    const wide = grid.tile ?? grid.w * grid.cell, high = grid.h * grid.cell, place = placeInk(surface, tattoo, [wide, high]);
    if (!place) continue;
    const spots = [], within = .009;
    for (let i = 0; i < points.length; i += 3) {
      const q = place.map(points.subarray(i, i + 3), normals.subarray(i, i + 3));
      if (q && abs(q[1]) < high / 2 + 8 && (grid.wrap || abs(q[0]) < wide / 2 + 8)) spots.push([points[i], points[i + 1], points[i + 2], within]);
    }
    if (!spots.length) spots.push([...place.frame.point.toArray(), .001 * max(wide, high)]);
    // Millimetres of skin to one unit of the map, for texels that are wider than a line.
    let skin = 0, map = 0, { data } = grid;
    const { point } = place.frame, [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    for (let f = 0; f < index.count; f += 3) {
      const [i, j, k] = [0, 1, 2].map(k => index.getX(f + k));
      if (a.fromArray(points, 3 * i).distanceToSquared(point) > 9e-4) continue;
      skin += b.fromArray(points, 3 * j).sub(a).cross(c.fromArray(points, 3 * k).sub(a)).length();
      map += abs((uv.getX(j) - uv.getX(i)) * (uv.getY(k) - uv.getY(i)) - (uv.getY(j) - uv.getY(i)) * (uv.getX(k) - uv.getX(i)));
    }
    const unit = map ? 1000 * sqrt(skin / map) : 0;
    fit.push(size => { data = size * unit > grid.cell ? blur(grid, grid.data, .42 * size * unit / grid.cell) : grid.data; });
    ink.push({ spots, paint(p, n, out) {
      const q = place.map(p, n);
      if (!q || !sample(grid, data, q[0], q[1], v)) return;
      for (let c = 0; c < 4; c++) out[c] = out[c] * (1 - v[3]) + v[c];
    } });
    const fresh = smooth(.25, .02, tattoo.years) * (1 - tattoo.removal), gone = tattoo.removal;
    if (fresh || gone) marks.push({ spots, paint(p, n, out) {
      const q = place.map(p, n);
      if (!q || !sample(grid, shape, q[0], q[1], v)) return;
      out[0] -= gone * v[3] * (.05 + .13 * melanin);
      out[1] += .28 * fresh * min(1, 1.5 * v[3]);
      out[3] += 8e-5 * fresh * v[3];
      out[4] += .14 * fresh * v[3];
      out[5] += .45 * gone * v[3];
    } });
  }
  return { ink, marks, soften: size => fit.forEach(set => set(size)) };
}

// --------------------------------------------------------------- Pictures

/** What melanin over the ink lets through. */
export const inkFilter = tone => tone.filter.map(f => exp(-tone.melanin * f));

/**
 * One picture for each part of the map that has ink. The pictures of `under`, with
 * the marks of the same person, go first in the same array: a phone or a Mac
 * gives a shader 16 textures, and shadows need the rest.
 */
export function inkTexture({ windows, scan, soften }, width, under = null) {
  const texels = 4 * width * width, first = under?.image.data.length ?? 0, data = new Uint8Array(first + texels * windows.length);
  if (under) data.set(under.image.data);
  windows.forEach((window, part) => {
    soften?.(window.size / width);
    scan(window, width, (i, out) => {
      for (let c = 0; c < 4; c++) data[first + texels * part + 4 * i + c] = round(255 * clamp(out[c]));
    });
  });
  const texture = new DataArrayTexture(data, width, width, data.length / texels);
  texture.name = 'Skin_ink';
  texture.format = RGBAFormat;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** Add the ink to a skin shader. It lies under freckles, moles, spots and blood. */
export function inkShader(shader, { skinInk, skinInkParts, skinOver }) {
  // Marks and ink of one person share an array.
  const own = shader.uniforms.skinParts?.value.length ?? 0, map = own ? 'skinOwn' : 'skinInk';
  Object.assign(shader.uniforms, { [map]: skinInk, skinInkParts, skinOver });
  const swap = (chunk, text) => {
    if (!shader.fragmentShader.includes(chunk)) throw new Error('The ink does not fit this skin shader: ' + chunk);
    shader.fragmentShader = shader.fragmentShader.replace(chunk, () => text);
  };
  swap('void main() {', `#define SKIN_INK ${skinInkParts.value.length}
${own ? '' : 'uniform sampler2DArray skinInk; '}uniform vec3 skinInkParts[SKIN_INK]; uniform vec3 skinOver;
vec4 readInk(vec2 at, vec2 gx, vec2 gy) {
  for (int i = 0; i < SKIN_INK; i++) {
    vec3 part = skinInkParts[i];
    vec2 q = (at - part.xy) * part.z;
    if (min(q.x, q.y) > 0.0 && max(q.x, q.y) < 1.0) return textureGrad(${map}, vec3(q, float(${2 * own} + i)), gx * part.z, gy * part.z);
  }
  return vec4(0.0);
}
void main() {`);
  swap('#include <color_fragment>', `#include <color_fragment>
{
  vec4 ink = readInk(vMapUv, dFdx(vMapUv), dFdy(vMapUv));
  diffuseColor.rgb = diffuseColor.rgb * (1.0 - ink.a) + skinOver * ink.rgb;
}`);
}

/** The ink on a body too coarse for pictures: the mean of the drawing around each vertex. */
export function stainInk(surface, drawn, tone, colour) {
  const { points, normals, index } = surface, over = inkFilter(tone), v = new Float64Array(4), sum = new Float64Array(4);
  for (const { tattoo, grid } of drawn) {
    if (!farTattoo(tattoo)) continue;
    const place = placeInk(surface, tattoo, [grid.tile ?? grid.w * grid.cell, grid.h * grid.cell]);
    if (!place) continue;
    // As wide as the triangles here are.
    let long = 0, edges = 0;
    const { point } = place.frame, near = i => hypot(points[3 * i] - point.x, points[3 * i + 1] - point.y, points[3 * i + 2] - point.z) < .06;
    for (let f = 0; f < index.count; f += 3) {
      const a = index.getX(f), b = index.getX(f + 1);
      if (!near(a)) continue;
      long += 1000 * hypot(...[0, 1, 2].map(k => points[3 * a + k] - points[3 * b + k]));
      edges++;
    }
    const wide = max(4, edges ? long / edges : 15), steps = 11;
    for (let i = 0; i < points.length; i += 3) {
      const q = place.map(points.subarray(i, i + 3), normals.subarray(i, i + 3));
      if (!q) continue;
      sum.fill(0);
      for (let a = 0; a < steps; a++) for (let b = 0; b < steps; b++) if (sample(grid, grid.data, q[0] + wide * (a / (steps - 1) - .5), q[1] + wide * (b / (steps - 1) - .5), v)) for (let c = 0; c < 4; c++) sum[c] += v[c] / steps ** 2;
      if (sum[3]) for (let c = 0; c < 3; c++) colour[i + c] = colour[i + c] * (1 - sum[3]) + over[c] * sum[c] / max(tone.rgb[c], .002);
    }
  }
}
