// Tattoos: ink in the dermis, under the pigment, pores and shine of the skin.
//
// A drawing becomes a grid in millimetres that holds how much of each cell the
// ink covers and the light that comes back from it, already multiplied by the
// cover (ink-draw.mjs). Years and a laser change that grid here. Each vertex of
// the skin knows its place in the drawing (ink-map.mjs). The rest of the skin
// reaches all of it through `tattooing`, at the end.
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, Vector3, Vector4 } from 'three';
import { expectOptions } from '../shared/options.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { smooth } from './chart.mjs';
import { drawing, inkColour, strokes } from './ink-draw.mjs';
import { corners, inkWindows, limbOf, placeInk, scanInk } from './ink-map.mjs';
import { middlePlaces, pairedPlaces } from './places.mjs';
import { tattooArt } from './tattoo-art.mjs';

const { abs, ceil, cos, exp, floor, hypot, max, min, PI, round, sin } = Math;
const FAR = 35;     // millimetres from which a tattoo shows on a coarse body
const FULL = 65535; // full cover, or all light, in a finished grid
const clamp = x => max(0, min(1, x));
export { inkWindows, placeInk } from './ink-map.mjs';

/** Draw art at a size in millimetres, at once. */
export const drawArt = (art, options) => finish(drawing(drawingOf(art), options));
const drawingOf = art => typeof art === 'string' ? tattooArt[art] : art;

const RANGE = { size: [5, 400], turn: [-360, 360], years: [0, 80], removal: [0, 1] };
/** Check one entry of `skin.tattoos` and complete it. */
export function skinTattoo(given, i) {
  const name = 'skin.tattoos[' + i + ']';
  if (given === null || typeof given !== 'object') throw new TypeError('Expected ' + name + ' as an object');
  expectOptions(given, ['art', 'at', 'side', 'size', 'shift', 'turn', 'years', 'removal', 'ink', 'wrap'], 'field of ' + name);
  const { art, at = 'forearm', side = null, shift = [0, 0], ink = null, wrap } = given;
  if (typeof art === 'string' ? !Object.hasOwn(tattooArt, art) : !art?.image && !Array.isArray(art?.shapes)) throw new RangeError(name + '.art is not a drawing or one of ' + Object.keys(tattooArt).join(', '));
  const drawing = drawingOf(art);
  if (drawing.image) {
    const { data, width, height } = drawing.image;
    if (!(width > 0 && height > 0) || data?.length !== 4 * width * height) throw new RangeError('Expected ' + name + '.art.image as RGBA data with its width and height');
  } else if (!Array.isArray(drawing.size) || drawing.size.length !== 2 || !drawing.size.every(x => x > 0 && x <= 400)) throw new RangeError('Expected ' + name + '.art.size as two lengths in millimetres');
  else for (const shape of drawing.shapes) for (const path of [shape.line, shape.fill, shape.clip]) if (typeof path === 'string') strokes(path);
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

// ------------------------------------------------------------------ Noise

const hash = (x, y, seed) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ h >>> 13, 1103515245);
  return ((h ^ h >>> 16) >>> 0) / 4294967296;
};
// Gradient noise (Perlin 2002, "Improving noise"), about -1 to 1.
function noise(x, y, seed) {
  const a = floor(x), b = floor(y), p = x - a, q = y - b, u = p * p * p * (p * (6 * p - 15) + 10), v = q * q * q * (q * (6 * q - 15) + 10);
  const at = (i, j) => {
    const turn = 2 * PI * hash(a + i, b + j, seed);
    return cos(turn) * (p - i) + sin(turn) * (q - j);
  };
  const low = at(0, 0) + u * (at(1, 0) - at(0, 0)), high = at(0, 1) + u * (at(1, 1) - at(0, 1));
  return 1.5 * (low + v * (high - low));
}
// Octaves of it, `sizes` in millimetres. Each is turned, so no lattice shows.
const clouds = (sizes, seed) => {
  const parts = sizes.map((size, k) => ({ c: cos(.6 + 1.9 * k) / size, s: sin(.6 + 1.9 * k) / size, much: .72 ** k })), all = hypot(...parts.map(({ much }) => much));
  return (x, y) => parts.reduce((sum, { c, s, much }, k) => sum + much * noise(c * x - s * y + 9.7 * k, s * x + c * y + 3.1 * k, seed + 37 * k), 0) / all;
};

// ------------------------------------------------------------- Whole grids

// A slow function of the place, for every cell: read each few cells, and between them in a line.
function filled({ w, h, cell }, step, read) {
  const n = max(1, round(step / cell)), W = ceil(w / n) + 1, H = ceil(h / n) + 1, few = new Float32Array(W * H), out = new Float32Array(w * h);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) few[j * W + i] = read(i * n, j * n);
  for (let j = 0; j < h; j++) {
    const b = floor(j / n), v = j / n - b;
    for (let i = 0; i < w; i++) {
      const a = floor(i / n), u = i / n - a, o = b * W + a;
      out[j * w + i] = (1 - v) * ((1 - u) * few[o] + u * few[o + 1]) + v * ((1 - u) * few[o + W] + u * few[o + W + 1]);
    }
  }
  return out;
}
// Clouds over a drawing. Round a limb they meet themselves.
const cloudy = (grid, sizes, seed) => {
  const at = clouds(sizes, seed), { w, cell, wrap } = grid, join = min(12, .25 * w * cell);
  return filled(grid, min(...sizes) / 6, (i, j) => {
    const x = i * cell, y = j * cell, t = wrap ? smooth(w * cell - join, w * cell, x) : 0;
    return (1 - t) * at(x, y) + (t && t * at(x - w * cell, y));
  });
};

// Blur a grid with `size` values to a cell, `sigma` in cells. Ink leaves over the outer edge only.
function blur({ w, h, wrap }, data, sigma, size = 4) {
  const reach = max(1, ceil(2.5 * sigma)), bell = Array.from({ length: reach + 1 }, (_, i) => exp(-.5 * (i / max(sigma, .05)) ** 2)), sum = 2 * bell.reduce((a, b) => a + b) - 1, weights = bell.map(x => x / sum);
  const row = size * w, pad = size * reach, line = new Float32Array(row + 4 * pad), across = new Float32Array(data.length), out = new Float32Array(data.length), full = new Uint8Array(h), none = new Float32Array(row);
  let left = wrap ? 0 : row, right = wrap ? row : 0;
  // Both neighbours at one distance have the same weight.
  const both = (to, from, near, far, k, low, high) => {
    const s = weights[k];
    if (k) for (let i = low; i < high; i++) to[from + i] += s * (line[near + i] + line[far + i]);
    else for (let i = low; i < high; i++) to[from + i] = s * line[near + i];
  };
  for (let j = 0; j < h; j++) {
    const from = j * row;
    let first = 0, last = w - 1;
    while (first < w && !data[from + size * first + size - 1]) first++;
    if (first === w) continue;
    while (!data[from + size * last + size - 1]) last--;
    full[j] = 1;
    line.fill(0);
    line.set(data.subarray(from, from + row), pad);
    if (wrap) {
      line.copyWithin(0, row, row + pad);
      line.copyWithin(pad + row, pad, 2 * pad);
    }
    const low = wrap ? 0 : size * max(0, first - reach), high = wrap ? row : size * min(w, last + reach + 1);
    left = min(left, low);
    right = max(right, high);
    for (let k = 0; k <= reach; k++) both(across, from, pad - size * k, pad + size * k, k, low, high);
  }
  const rows = Array.from({ length: h }, (_, j) => full[j] ? across.subarray(j * row, (j + 1) * row) : none);
  for (let j = 0; j < h; j++) {
    const to = out.subarray(j * row, (j + 1) * row);
    for (let k = 0; k <= reach; k++) {
      const a = rows[j - k] ?? none, b = rows[j + k] ?? none, s = k ? weights[k] : .5 * weights[0];
      if (a !== none || b !== none) for (let i = left; i < right; i++) to[i] += s * (a[i] + b[i]);
    }
  }
  return out;
}

// The cover around each cell, as the mean over a bell of `sigma` millimetres.
function around(grid, sigma) {
  const { w, h, cell, wrap, data } = grid, n = max(1, round(.6 * sigma / cell)), W = ceil(w / n), H = ceil(h / n), few = new Float32Array(W * H);
  for (let j = 0; j < h; j++) for (let i = 0, b = floor(j / n) * W; i < w; i++) few[b + floor(i / n)] += data[4 * (j * w + i) + 3] / (n * n);
  const soft = blur({ w: W, h: H, wrap }, few, sigma / cell / n, 1), out = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    const y = max(0, min(H - 1.001, (j + .5) / n - .5)), b = floor(y), v = y - b;
    for (let i = 0; i < w; i++) {
      const x = max(0, min(W - 1.001, (i + .5) / n - .5)), a = floor(x), u = x - a, o = b * W + a, p = min(1, W - 1 - a), q = b + 1 < H ? W : 0;
      out[j * w + i] = (1 - v) * ((1 - u) * soft[o] + u * soft[o + p]) + v * ((1 - u) * soft[o + q] + u * soft[o + q + p]);
    }
  }
  return out;
}

// Four cells in one, for ink that has lost its finer lines.
function halved({ w, h, cell, data, ...grid }) {
  const W = w >> 1, H = h >> 1, out = new Float32Array(4 * W * H);
  for (let j = 0; j < 2 * H; j++) for (let i = 0; i < 2 * W; i++) for (let c = 0, from = 4 * (j * w + i), to = 4 * ((j >> 1) * W + (i >> 1)); c < 4; c++) out[to + c] += .25 * data[from + c];
  return { ...grid, w: W, h: H, cell: 2 * cell, data: out };
}

// ------------------------------------------------------------------ Years

/** How far ink has spread after some years, as the sigma of a blur in millimetres. */
export const spreadOf = years => .02 + .05 * min(1, years) + .0125 * years;

/**
 * The drawing after some years. Cells of the dermis that hold the ink die, and
 * others take it up again a little further on (Baranska et al. 2018, J Exp Med
 * 215:1115), so lines widen and gaps close. How many millimetres that makes in a
 * year, and how much gets lost, is our choice by eye: nobody has measured it.
 */
export const ageInk = (grid, years, seed) => finish(ageing(grid, years, seed));
function* ageing(fresh, years, seed = 0) {
  const sigma = spreadOf(years), grid = .75 * sigma > 2.2 * fresh.cell && !(fresh.w % 2 || fresh.h % 2) ? halved(fresh) : fresh, { w, h, cell, data } = grid;
  const near = around(grid, .6);
  yield;
  const some = cloudy(grid, [9, 5], seed + 1);
  yield;
  const soft = new Float32Array(data.length), firm = new Float32Array(data.length), old = 1 - exp(-years / 28), faded = 1 - exp(-years / 13);
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    const a = data[o + 3];
    if (!a) continue;
    // Colours go first, black stays longest, most of all where it is solid.
    const light = clamp(2.4 * max(data[o], data[o + 1], data[o + 2]) / a - .04), solid = smooth(.55, .95, near[i]);
    const kept = 1 - (.42 * (1 - light) * (1 - .9 * solid) * old + .42 * light * faded) * (.9 + .1 * some[i]);
    // Heavy lines hold more ink that can wander.
    const share = clamp(.15 + .6 * near[i] + .3 * some[i]);
    for (let c = 0; c < 4; c++) {
      soft[o + c] = data[o + c] * kept * share;
      firm[o + c] = data[o + c] * kept * (1 - share);
    }
  }
  yield;
  const wide = blur(grid, soft, 1.35 * sigma / cell);
  yield;
  const fine = blur(grid, firm, .75 * sigma / cell);
  for (let i = 0; i < wide.length; i++) wide[i] += fine[i];
  return { ...grid, data: wide };
}

/**
 * The drawing after laser sessions. Dense ink lasts longest, black goes first,
 * red soon after, then green and blue, then yellow and white. The ink breaks up in clouds of a
 * few millimetres, so outlines fade in stretches.
 */
export const clearInk = (grid, removal, seed) => finish(clearing(grid, removal, seed));
function* clearing(grid, removal, seed = 0) {
  if (!removal) return grid;
  const { w, h, data } = grid, out = new Float32Array(data.length), near = around(grid, .7);
  yield;
  const cloud = cloudy(grid, [12, 6, 3], seed + 11);
  yield;
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    const a = data[o + 3];
    if (!a) continue;
    const r = data[o] / a, g = data[o + 1] / a, b = data[o + 2] / a, hue = .08 * smooth(.02, .12, max(g, b) - r) + .2 * smooth(.2, .5, g) - .07 * smooth(.05, .3, r - g);
    const lasts = max(.16, .33 + .36 * smooth(.1, .85, near[i]) + hue + .32 * cloud[i] * (1 - .25 * near[i])), kept = 1 - smooth(.5 * lasts, min(1, 1.35 * lasts), removal);
    for (let c = 0; c < 4; c++) out[o + c] = data[o + c] * kept;
  }
  return { ...grid, data: out };
}

// The thin skin over the ink sends back a little light, blue most of all. More
// of the ink of an old tattoo lies deep, and what a laser leaves does too.
const VEIL = [.016, .022, .029], DEEP = [.074, .123, .157];
function veiled({ data, ...grid }, years, removal) {
  const deep = (years / 25) ** 1.17 + .8 * removal, out = new Uint16Array(data.length);
  for (let o = 0; o < out.length; o += 4) {
    const a = data[o + 3];
    if (!a) continue;
    // Bright pigments shine through more of it than black does.
    const dark = 1 - .55 * smooth(.04, .3, max(data[o], data[o + 1], data[o + 2]) / a);
    for (let c = 0; c < 3; c++) out[o + c] = FULL * clamp(data[o + c] + a * dark * (VEIL[c] + DEEP[c] * deep)) + .5;
    out[o + 3] = FULL * clamp(a) + .5;
  }
  return { ...grid, data: out };
}

// Side by side until a band goes round most of a limb, so that its repeats don't age alike.
function repeated(grid) {
  if (!grid.wrap) return grid;
  const { w, h, cell, wide, data } = grid, times = max(1, min(ceil(170 / wide), floor(1e6 / (w * h)))), out = new Float32Array(4 * times * w * h);
  for (let j = 0; j < h; j++) for (let k = 0; k < times; k++) out.set(data.subarray(4 * j * w, 4 * (j + 1) * w), 4 * (j * times + k) * w);
  return { ...grid, w: times * w, cell, data: out };
}

const scaled = (data, by, Type, up = Type === Float32Array ? 0 : .5) => {
  const out = new Type(data.length);
  for (let i = 0; i < out.length; i++) if (data[i]) out[i] = by * data[i] + up;
  return out;
};
// Drawings that were just made, so a crowd or a new age of the same piece need no pen.
const known = new Map(), names = new WeakMap(), ROOM = 3e6; // cells
let unnamed = 0;
function* fresh({ art, size, wrap, ink }) {
  if (typeof art !== 'string' && !names.has(art)) names.set(art, ++unnamed);
  const key = [typeof art === 'string' ? art : names.get(art), size, wrap, ink].join();
  let had = known.get(key);
  known.delete(key);
  if (!had) {
    const grid = yield* drawing(drawingOf(art), { size, wrap, ink });
    had = { ...grid, data: scaled(grid.data, FULL, Uint16Array) };
  }
  known.set(key, had);
  let cells = 0;
  for (const [name, { w, h }] of [...known].reverse()) if ((cells += w * h) > ROOM && name !== key) known.delete(name);
  return repeated({ ...had, data: scaled(had.data, 1 / FULL, Float32Array) });
}

/** Prepare the drawings of a person once, for every mesh and level. `grid.data` counts to 65535. */
export const drawTattoos = (tattoos, seed) => finish(drawingTattoos(tattoos, seed));
export function* drawingTattoos(tattoos, seed) {
  const out = [];
  for (const [i, tattoo] of tattoos.entries()) {
    const own = (seed + 104729 * (i + 1)) >>> 0, pen = yield* fresh(tattoo);
    yield;
    const aged = yield* ageing(pen, tattoo.years, own);
    yield;
    const grid = veiled(yield* clearing(aged, tattoo.removal, own), tattoo.years, tattoo.removal), heals = smooth(.25, .02, tattoo.years) * (1 - tattoo.removal);
    // What the needle did to the skin reaches a little further than the ink, and a laser's spots further still.
    const edge = heals || tattoo.removal ? scaled(around(pen, tattoo.removal ? 1.6 : .9), 255, Uint8Array) : null;
    out.push({ tattoo, seed: own, grid, heals, touched: edge && { ...pen, data: edge } });
    yield;
  }
  return out;
}

// Read a drawing between its cells. `out` gets `size` values; false when outside.
function sample({ w, h, cell, wrap, data }, x, y, out, size = 4) {
  const i0 = x / cell + w / 2 - .5, j0 = y / cell + h / 2 - .5, i = floor(i0), j = floor(j0), a = i0 - i, b = j0 - j;
  if (!(j >= 0 && j < h - 1) || (!wrap && !(i >= 0 && i < w - 1))) return false;
  const l = wrap ? (i % w + w) % w : i, r = wrap ? (l + 1) % w : i + 1, p = size * (j * w + l), q = size * (j * w + r), up = size * w;
  for (let c = 0; c < size; c++) out[c] = (1 - b) * ((1 - a) * data[p + c] + a * data[q + c]) + b * ((1 - a) * data[p + up + c] + a * data[q + up + c]);
  return true;
}

/**
 * The ink of a person on one mesh, and `marks` for `layering` with what the
 * needle or the laser does to the skin itself. A picture shows at most `most`
 * millimetres of ink, where the map allows it.
 */
export function* paintingTattoos(surface, drawn, { melanin }, most = 110) {
  const { points } = surface, list = [], marks = [], v = new Float64Array(4), q = new Float64Array(6);
  for (const { tattoo, grid, heals, touched } of drawn) {
    const place = placeInk(surface, tattoo, [grid.wide, grid.high]);
    yield;
    if (!place) continue;
    list.push({ place, grid });
    if (!touched) continue;
    const spots = [], gone = tattoo.removal;
    for (let i = 0; i < points.length / 3; i++) if (abs(place.at[2 * i + 1]) < grid.high / 2 + 14 && (place.period || abs(place.at[2 * i]) < grid.wide / 2 + 14)) spots.push([points[3 * i], points[3 * i + 1], points[3 * i + 2], .014]);
    spots.push([...place.frame.point.toArray(), .001 * min(60, max(grid.wide, grid.high))]);
    marks.push({ spots, paint(p, n, out, near, texel, t, w) {
      if (!t || !corners(place, t, q)) return;
      const x = w[0] * q[0] + w[1] * q[2] + w[2] * q[4], y = w[0] * q[1] + w[1] * q[3] + w[2] * q[5];
      if (!sample(touched, x, y, v, 1) || !v[0]) return;
      const much = v[0] / 255;
      out[0] -= gone * min(1, 2 * much) * (.07 + .14 * melanin);
      out[1] += .4 * heals * min(1, 2.2 * much);
      out[5] += .4 * gone * much;
      if (!heals || !sample(grid, x, y, v)) return;
      out[3] += 9e-5 * heals * v[3] / FULL;
      out[4] += .2 * heals * v[3] / FULL;
    } });
  }
  const found = list.length ? inkWindows(surface, list, most) : null, places = list.map(({ place }) => place);
  yield;
  if (!found) return { ink: null, marks };
  /** Call `visit(texel, out)` with the light and the cover of the ink. */
  const scan = (window, width, visit) => {
    // A texel wider than the cells takes their mean.
    const texel = found.windows.reduce((sum, { mm }) => sum + max(mm[0] * window.size, mm[1] * (window.high ?? window.size)) / width, 0) / found.windows.length;
    const grids = list.map(({ grid }) => texel > 1.3 * grid.cell ? { ...grid, data: blur(grid, grid.data, .42 * texel / grid.cell) } : grid);
    scanInk(surface, places, found.faces, window, width, (k, x, y, out) => {
      if (sample(grids[k], x, y, v)) for (let c = 0, rest = 1 - v[3] / FULL; c < 4; c++) out[c] = out[c] * rest + v[c] / FULL;
    }, visit);
  };
  return { ink: { ...found, scan }, marks };
}

// --------------------------------------------------------------- Pictures

/** What melanin over the ink lets through. */
export const inkFilter = tone => tone.filter.map(f => exp(-tone.melanin * f));

/** Texels on a side for pictures of the ink: a tenth of a millimetre to one near a camera, a fifth on a figure farther off. */
export const inkWidth = ({ wide }, fine, marked) => {
  const [least, most, texel] = fine ? [marked ? 512 : 256, 1024, .09] : [256, 512, .2];
  return min(most, max(least, 2 ** ceil(Math.log2(wide / texel))));
};

/**
 * One picture for each part of the map that has ink. The pictures of `under`, with
 * the marks of the same person, go first in the same array: a phone or a Mac
 * gives a shader 16 textures, and shadows need the rest.
 */
export function inkTexture({ windows, scan }, width, under = null) {
  const texels = 4 * width * width, first = under?.image.data.length ?? 0, data = new Uint8Array(first + texels * windows.length);
  if (under) data.set(under.image.data);
  windows.forEach((window, part) => scan(window, width, (i, out) => {
    // Black ink has few steps of light, so what rounding leaves over goes to some of the texels.
    const o = first + texels * part + 4 * i, x = i % width, y = i / width | 0, some = (.75487767 * x + .56984029 * y) % 1;
    for (let c = 0; c < 4; c++) data[o + c] = out[3] ? min(255, 255 * clamp(out[c]) + some) : 0;
  }));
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
${own ? '' : 'uniform sampler2DArray skinInk; '}uniform vec4 skinInkParts[SKIN_INK]; uniform vec3 skinOver;
vec4 readInk(vec2 at, vec2 gx, vec2 gy) {
  for (int i = 0; i < SKIN_INK; i++) {
    vec4 part = skinInkParts[i];
    vec2 q = (at - part.xy) * part.zw;
    if (min(q.x, q.y) > 0.0 && max(q.x, q.y) < 1.0) return textureGrad(${map}, vec3(q, float(${2 * own} + i)), gx * part.zw, gy * part.zw);
  }
  return vec4(0.0);
}
void main() {`);
  swap('#include <color_fragment>', `#include <color_fragment>
{
  vec2 inkX = dFdx(vMapUv), inkY = dFdy(vMapUv);
  vec4 ink = readInk(vMapUv, inkX, inkY);
  diffuseColor.rgb = diffuseColor.rgb * (1.0 - ink.a) + skinOver * ink.rgb;
}`);
}

/** The ink on a body too coarse for pictures: the mean of the drawing around each vertex. */
export function stainInk(surface, drawn, tone, colour) {
  const { points, index } = surface, over = inkFilter(tone), v = new Float64Array(4), sum = new Float64Array(4);
  for (const { tattoo, grid } of drawn) {
    if (!farTattoo(tattoo)) continue;
    const place = placeInk(surface, tattoo, [grid.wide, grid.high]);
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
    for (let i = 0; i < points.length / 3; i++) {
      const x = place.at[2 * i], y = place.at[2 * i + 1];
      if (x !== x) continue;
      sum.fill(0);
      for (let a = 0; a < steps; a++) for (let b = 0; b < steps; b++) if (sample(grid, x + wide * (a / (steps - 1) - .5), y + wide * (b / (steps - 1) - .5), v)) for (let c = 0; c < 4; c++) sum[c] += v[c] / FULL / steps ** 2;
      if (sum[3]) for (let c = 0; c < 3; c++) colour[3 * i + c] = colour[3 * i + c] * (1 - sum[3]) + over[c] * sum[c] / max(tone.rgb[c], .002);
    }
  }
}

/** All that the skin of a figure asks of its tattoos. Without a tattoo, none of it runs. */
export const tattooing = Object.freeze({
  check: skinTattoo,
  adults: expectAdult,
  far: tattoos => tattoos.some(farTattoo),
  draw: drawingTattoos,
  stain: stainInk,
  /**
   * The tattoos on one mesh: `marks` for the painted layers of its skin, and
   * `ink` or null. `under(width)` gives the picture of those layers, or null.
   */
  *on(surface, drawn, tone, fine, under) {
    const { ink, marks } = yield* paintingTattoos(surface, drawn, tone);
    if (!ink) return { ink, marks };
    const over = inkFilter(tone);
    let picture = null;
    // Painted when the figure is first drawn.
    const drawnInk = () => {
      if (!picture) {
        const width = inkWidth(ink, fine, under(0));
        picture = inkTexture(ink, width, under(width));
      }
      return picture;
    };
    const uniforms = { skinOver: { value: new Vector3(...over) }, skinInkParts: { value: ink.windows.map(({ u, v, size, high }) => new Vector4(u, v, 1 / size, 1 / high)) },
      skinInk: { get value() { return drawnInk(); } } };
    return { marks, ink: { over, scan: ink.scan, picture: drawnInk, key: '-ink' + ink.windows.length, shade: shader => inkShader(shader, uniforms), dispose: () => picture?.dispose() } };
  },
});
