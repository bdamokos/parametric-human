// What time and lasers do to ink: spreading and fading over the years, the
// grains that laser sessions leave, and the skin of the first weeks.
import { finish } from '../shared/pose-grid.mjs';
import { smooth } from './chart.mjs';

const { ceil, cos, exp, floor, hypot, log, max, min, PI, round, sin } = Math;
const clamp = x => max(0, min(1, x));

// ------------------------------------------------------------------ Noise

const hash = (x, y, seed) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ h >>> 13, 1103515245);
  return ((h ^ h >>> 16) >>> 0) / 4294967296;
};
// Gradient noise (Perlin 2002, "Improving noise"), about -1 to 1.
// It repeats after `tile` steps, when a tile asks for that.
function noise(x, y, seed, tile = 0) {
  const a = floor(x), b = floor(y), p = x - a, q = y - b, u = p * p * p * (p * (6 * p - 15) + 10), v = q * q * q * (q * (6 * q - 15) + 10);
  const at = (i, j) => {
    const turn = 2 * PI * (tile ? hash((a + i) % tile, (b + j) % tile, seed) : hash(a + i, b + j, seed));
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
export const cloudy = (grid, sizes, seed) => {
  const at = clouds(sizes, seed), { w, cell, wrap } = grid, join = min(12, .25 * w * cell);
  return filled(grid, min(...sizes) / 6, (i, j) => {
    const x = i * cell, y = j * cell, t = wrap ? smooth(w * cell - join, w * cell, x) : 0;
    return (1 - t) * at(x, y) + (t && t * at(x - w * cell, y));
  });
};

// Blur a grid with `size` values to a cell, `sigma` in cells. Ink leaves over the outer edge only.
export function blur({ w, h, wrap }, data, sigma, size = 4) {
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
export function around(grid, sigma) {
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

/** How far ink has spread after some years, in millimetres. */
export const spreadOf = years => .02 + .05 * min(1, years) + .0125 * years;

/**
 * The drawing after some years. Cells of the dermis that hold the ink die, and
 * others take it up again a little further on (Baranska et al. 2018, J Exp Med
 * 215:1115). Most of it stays near, and a little goes far. So it is the amount
 * of ink that spreads here, and the cover follows from that: where much ink lies
 * close together the skin stays dark up to a soft edge and small gaps close,
 * while hairlines and dots thin out to a grey tone. How many millimetres that
 * makes in a year, and how much gets lost, is our choice by eye, from
 * photographs of tattoos of 13 to 17 years and older: nobody has measured it.
 */
export const ageInk = (grid, years, seed) => finish(ageing(grid, years, seed));
export function* ageing(fresh, years, seed = 0) {
  const sigma = spreadOf(years), grid = NEAR * sigma > 2.2 * fresh.cell && !(fresh.w % 2 || fresh.h % 2) ? halved(fresh) : fresh, { w, h, cell, data } = grid;
  const near = around(grid, .6);
  yield;
  const some = cloudy(grid, [9, 5], seed + 1), slow = cloudy(grid, [34, 17], seed + 3);
  yield;
  const soft = new Float32Array(data.length), firm = new Float32Array(data.length), old = 1 - exp(-years / 28), faded = 1 - exp(-years / 13);
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    const a = data[o + 3];
    if (!a) continue;
    // Colours go first and in patches, black stays longest, most of all where it is
    // solid. Sun and friction differ from place to place too.
    const light = clamp(2.4 * max(data[o], data[o + 1], data[o + 2]) / a - .04), solid = smooth(.3, .85, near[i]);
    const kept = clamp(1 - LOST * (1 - light) * (1 - .85 * solid) * faded * (.9 + .25 * some[i]) - .72 * light * faded * clamp(.72 + .55 * some[i] + .35 * slow[i]) - .25 * old * clamp(.4 + slow[i]));
    // Heavy lines hold more ink that can wander.
    const far = clamp(.1 + .3 * near[i] + .12 * some[i]), much = a * kept;
    soft[o + 3] = much * far;
    firm[o + 3] = much * (1 - far);
    // Inks that mix take light away together, so black wins over a colour.
    for (let c = 0; c < 3; c++) {
      const taken = -log(max(1e-3, data[o + c] / a));
      soft[o + c] = taken * soft[o + 3];
      firm[o + c] = taken * firm[o + 3];
    }
  }
  yield;
  const wide = blur(grid, soft, FAR * sigma / cell);
  yield;
  const fine = blur(grid, firm, NEAR * sigma / cell);
  yield;
  // Clumps of cells full of ink, half a millimetre wide, fray the edges.
  const clump = cloudy(grid, [1.3, .7], seed + 5), dense = DENSE * (1 - exp(-years / 12));
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    const much = wide[o + 3] + fine[o + 3];
    if (much < 1e-5) {
      wide.fill(0, o, o + 4);
      continue;
    }
    let most = 0;
    for (let c = 0; c < 3; c++) most = max(most, wide[o + c] = exp(-(wide[o + c] + fine[o + c]) / much));
    const k = dense * (1 - .8 * clamp(2.4 * most - .04)), there = min(1, much * exp(CLUMP * old * clump[i] * (1.15 - min(1, much)))), cover = k > .01 ? (1 - exp(-k * there)) / (1 - exp(-k)) : there;
    for (let c = 0; c < 3; c++) wide[o + c] *= cover;
    wide[o + 3] = cover;
  }
  return { ...grid, data: wide };
}
// Widths of the two bells as shares of the spread, how much of a hairline gets lost, how soon ink covers the skin, and how uneven its edges get.
const NEAR = .62, FAR = 2.1, LOST = .64, DENSE = 2.5, CLUMP = .85;

// ------------------------------------------------------------------ Laser

// Grains between a quarter of a millimetre and one, on a tile of 256 cells. Each
// cell holds its rank among all, so the grains above c cover the share 1 - c.
const GRAIN = .1, SIDE = 256, SOFT = .9; // SOFT: how gradually a grain ends, as a share of all ranks
let grains;
function grainRank() {
  if (grains) return grains;
  const n = SIDE * SIDE, value = Float32Array.from({ length: n }, (_, i) => {
    const x = (i % SIDE + .5) / SIDE, y = (floor(i / SIDE) + .5) / SIDE;
    return noise(27 * x, 27 * y, 5, 27) + .8 * noise(41 * (x + y), 41 * (y - x) + 41, 7, 41) + .6 * noise(71 * x, 71 * y, 6, 71);
  });
  grains = new Float32Array(n);
  Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => value[a] - value[b]).forEach((i, rank) => { grains[i] = (rank + .5) / n; });
  return grains;
}

/**
 * The drawing after laser sessions. Each pass shatters pigment and the body
 * carries a part of it off, so ink gets thinner everywhere and breaks up into
 * grains (Ahn et al. 2017, Sci Rep 7:1533), here of .2 to 1 mm. Some places
 * of 5 to 15 mm are nearly clear while others hardly change. Shading goes first, then thin lines, which end as dashes, and
 * packed ink last. Black, which absorbs every laser, goes before red, and green
 * and yellow stay longest. How fast each goes is our choice by eye.
 */
export const clearInk = (grid, removal, seed) => finish(clearing(grid, removal, seed));
export function* clearing(grid, removal, seed = 0) {
  if (!removal) return grid;
  const { w, h, cell, data } = grid, out = new Float32Array(data.length), near = around(grid, .7), rank = grainRank();
  yield;
  const patch = cloudy(grid, [15, 7, 2.6], seed + 11), dash = cloudy(grid, [3.2, 1.8], seed + 12), last = 1 - removal ** 8, thin = 1 - .3 * removal;
  yield;
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    const a = data[o + 3];
    if (!a) continue;
    const r = data[o] / a, g = data[o + 1] / a, b = data[o + 2] / a, hue = .1 * smooth(.05, .3, r - g) + .26 * smooth(.02, .12, max(g, b) - r) + .2 * smooth(.2, .5, g);
    // A line is dense in itself, and packed ink all around too.
    const solid = max(near[i], .55 * a), packed = smooth(.4, .95, near[i]), lasts = .5 + .42 * smooth(.24, .42, solid) + .24 * packed + hue + (.35 + .65 * packed) * max(-.5, min(.45, 1.3 * patch[i])), left = clamp(1 - removal / lasts);
    if (!left) continue;
    // Turned, so that no rows of grains show.
    const p = (i % w) * cell / GRAIN, q = floor(i / w) * cell / GRAIN, x = floor(.857 * p - .515 * q) + seed % 251 & SIDE - 1, y = floor(.515 * p + .857 * q) + seed % 239 & SIDE - 1;
    const share = .65 * (1 - packed), at = (1 - share) * rank[y * SIDE + x] + share * smooth(-.6, .6, dash[i]);
    // Much of what goes is spread evenly: the ink between the grains gets pale before it is gone.
    const kept = thin * last * (.74 * left * (1 - 1.5 * share) + (.26 + 1.11 * share) * clamp((left * (1 + SOFT) - at) / SOFT));
    for (let c = 0; c < 4; c++) out[o + c] = data[o + c] * kept;
  }
  return { ...grid, data: out };
}

// ------------------------------------------------------------ First weeks

/**
 * Redness of the skin around fresh ink, 0 to 1: over the whole piece, most where
 * the needle packed ink, and in patches.
 */
export function soreness(pen, seed) {
  const { w, h, cell, wrap } = pen, wide = around(pen, 2.6), patch = cloudy(pen, [7, 3, 1.3], seed + 21), out = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = j * w + i, edge = cell * min(j, h - 1 - j, wrap ? h : min(i, w - 1 - i));
    if (wide[o] > .004) out[o] = clamp((.25 * smooth(0, .12, wide[o]) + .75 * smooth(.12, .62, wide[o])) * (.7 + 1.1 * patch[o])) * smooth(0, 2.6, edge);
  }
  return out;
}

/**
 * Dry skin that is about to come off, 0 to 1: a thin, cloudy film over all the ink,
 * and in it ragged scraps of some millimetres, which lift at one side. They follow
 * the ink, because the skin was hurt there.
 */
export function flakes(grid, seed) {
  const { w, h, cell, data } = grid, near = around(grid, .7), out = new Float32Array(w * h), patch = cloudy(grid, [9, 4], seed + 31), film = cloudy(grid, [3.4, 1.3, .6], seed + 32);
  const bend = cloudy(grid, [1.1, .5], seed + 33), scrap = clouds([3, 1.4, .5], seed + 34), lift = .4;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = j * w + i, a = data[4 * o + 3];
    if (!a) continue;
    const inked = max(near[o], .6 * a), thin = .055 + .05 * film[o], much = smooth(.2, .6, inked) * smooth(-.12, .3, patch[o]);
    out[o] = clamp(thin);
    if (!much) continue;
    // A bent place reads the noise, so that the edges fray.
    const x = i * cell + .7 * bend[o], y = j * cell - .7 * bend[o], here = scrap(x, y), scale = smooth(.04, .3, here);
    // The side that has come loose stands off the ink and is the paler one.
    if (scale) out[o] = clamp(thin + much * scale * (.13 + .2 * smooth(0, .4, here - scrap(x + lift, y + .6 * lift))));
  }
  return out;
}
