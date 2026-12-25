// Pen and needle: a drawing in millimetres becomes a grid of ink.
//
// A cell holds the light that comes back from the ink, already multiplied by
// the cover, and the cover. Row 0 lies at the bottom.
const { abs, ceil, floor, hypot, max, min, PI, round, sqrt } = Math;
const CELL = .1, MOST = 8e5; // millimetres to a cell, and the most cells of one drawing
const clamp = x => max(0, min(1, x));
const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;


/** Light that comes back from a full cover of each ink, linear. */
export const INKS = Object.freeze({ black: [.012, .013, .015], red: [.4, .022, .022], dark_red: [.16, .012, .016], green: [.035, .15, .05], dark_green: [.014, .05, .026], blue: [.025, .09, .33], yellow: [.72, .43, .035], brown: [.12, .05, .022], white: [.78, .76, .7] });
/** Linear light from a full cover of an ink: a name or #rrggbb. */
export function inkColour(ink = 'black') {
  if (Object.hasOwn(INKS, ink)) return INKS[ink];
  if (!/^#[0-9a-f]{6}$/i.test(ink)) throw new RangeError('Unknown ink ' + ink + ', not #rrggbb or one of ' + Object.keys(INKS).join(', '));
  // No ink is blacker than carbon under a little skin.
  return [1, 3, 5].map(i => max(.012, linear(parseInt(ink.slice(i, i + 2), 16) / 255)));
}

// ----------------------------------------------------------------- Curves

// A smooth curve through the points, closed or open (Catmull-Rom).
function through(points, closed, step) {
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
  out.push(closed ? [...points[0], 1] : [...points[n - 1], 1]);
  return out;
}

const paths = new Map();
/**
 * The strokes of a path in the notation of SVG, with absolute M, L, C, S and Z
 * and `y` up: lists of `[x, y, t]`, where `t` is the share of the way.
 */
export function strokes(path) {
  if (paths.has(path)) return paths.get(path);
  const out = [], bad = () => { throw new RangeError('Expected a path of M, L, C, S and Z with their numbers, not ' + path); };
  let pen, start, turn, list;
  for (const [, letter, rest] of path.matchAll(/([a-z])([^a-z]*)/gi)) {
    const v = (rest.match(/-?(\d+\.?\d*|\.\d+)/g) ?? []).map(Number), need = { M: 2, L: 2, C: 6, S: 4, Z: 0 }[letter];
    if (need === undefined || (need ? !v.length || v.length % need : v.length) || (letter !== 'M' && !pen)) bad();
    if (letter === 'Z') list.push(pen = [...start]);
    for (let i = 0; i < v.length; i += need) {
      const to = v.slice(i + need - 2, i + need);
      if (letter === 'M' && !i) out.push(list = [start = to]);
      else if (need === 2) list.push(to);
      else {
        const a = letter === 'C' ? v.slice(i, i + 2) : turn ?? pen, b = v.slice(i + need - 4, i + need - 2), long = hypot(a[0] - pen[0], a[1] - pen[1]) + hypot(b[0] - a[0], b[1] - a[1]) + hypot(to[0] - b[0], to[1] - b[1]), n = max(3, min(60, ceil(long / .4)));
        for (let k = 1; k <= n; k++) {
          const t = k / n, s = 1 - t;
          list.push([0, 1].map(j => s * s * s * pen[j] + 3 * s * s * t * a[j] + 3 * s * t * t * b[j] + t * t * t * to[j]));
        }
        turn = [2 * to[0] - b[0], 2 * to[1] - b[1]];
      }
      if (need === 2) turn = null;
      pen = to;
    }
  }
  if (!out.length) bad();
  const lines = out.map(points => {
    let way = 0;
    const far = points.map((p, i) => way += i ? hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0);
    return points.map(([x, y], i) => [x, y, far[i] / (way || 1)]);
  });
  if (paths.size > 2000) paths.clear();
  paths.set(path, lines);
  return lines;
}

// The outlines of a shape as lists of `[x, y, t]`.
function outlines({ line, fill, circle, r, closed, sharp }) {
  if (circle) return [Array.from({ length: 73 }, (_, i) => [circle[0] + r * Math.cos(i * PI / 36), circle[1] + r * Math.sin(i * PI / 36), i / 72])];
  const given = line ?? fill, round = closed || !line;
  if (typeof given === 'string') return strokes(given);
  if (!sharp) return [through(given, round, .5)];
  const points = given.map((p, i) => [p[0], p[1], i / (given.length - 1)]);
  return [round ? [...points, [...given[0], 1]] : points];
}

const along = (list, t) => {
  if (!Array.isArray(list)) return list;
  const x = t * (list.length - 1), i = min(list.length - 2, floor(x));
  return list.length < 2 ? list[0] : list[i] + (list[i + 1] - list[i]) * (x - i);
};

// ------------------------------------------------------------------- Dots

// Points on a tile, in an order in which the first ones lie as evenly as all of
// them: each is the best of some candidates, the one farthest from those before
// it (Mitchell 1991, "Spectrally optimal sampling for distribution ray tracing").
const TILE = 12, DENSEST = 6.6; // millimetres, and dots to a square millimetre
let even;
function evenDots() {
  if (even) return even;
  const n = round(DENSEST * TILE * TILE), x = new Float32Array(n), y = new Float32Array(n);
  let state = 20260 >>> 0;
  const next = () => {
    state = state + 0x6d2b79f5 | 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  for (let i = 0; i < n; i++) {
    let best = -1;
    for (let k = 0; k < 28; k++) {
      const a = TILE * next(), b = TILE * next();
      let near = Infinity;
      for (let j = 0; j < i && near > best; j++) {
        let p = abs(a - x[j]), q = abs(b - y[j]);
        if (p > TILE / 2) p = TILE - p;
        if (q > TILE / 2) q = TILE - q;
        near = min(near, p * p + q * q);
      }
      if (near > best) [best, x[i], y[i]] = [near, a, b];
    }
  }
  return even = { n, x, y };
}

// Diameters of the dots in millimetres: a needle that whips off the skin leaves
// finer ones than one that sets each dot by itself.
const DOTS = { pepper: [.25, .34], dots: [.32, .45] };
const FULL = .55; // the most that round dots cover before they run into each other

// ---------------------------------------------------------------- Drawing

/**
 * Draw art at a size in millimetres: `{ w, h, cell, data }` with red, green,
 * blue and cover for each cell. `wrap` art repeats to the sides, and has no
 * margin there.
 */
export function* drawing(given, { size, wrap = false, ink = null } = {}) {
  const { image } = given, [W, H] = image ? [image.width, image.height] : given.size;
  // Room at the edge for ink that spreads.
  const scale = size / (wrap ? H : max(W, H)), wide = W * scale, high = H * scale, margin = 3, mx = wrap ? 0 : margin;
  const cell = max(CELL, sqrt((wide + 2 * mx) * (high + 2 * margin) / MOST)), w = 2 * round((wide + 2 * mx) / cell / 2), h = 2 * round((high + 2 * margin) / cell / 2), data = new Float32Array(4 * w * h), own = ink && inkColour(ink);
  // Whole cells to a repeat of a band, so those can be a little wider than they are high.
  const cx = wrap ? wide / w : cell, left = .5 * w - .5, low = .5 * h - .5, toX = x => x * scale / cx + left, toY = y => y * scale / cell + low;
  const grid = { w, h, cell, wrap, data, wide: wrap ? w * cell : wide, high }, cover = new Float32Array(w * h);
  if (image) {
    for (let j = 0; j < h; j++) {
      if (j % 64 === 0) yield;
      for (let i = 0; i < w; i++) {
        const x = (i - left) * cx / scale + W / 2 - .5, y = H / 2 - (j - low) * cell / scale - .5, a = floor(x), b = floor(y);
        if (x < -.5 || y < -.5 || x > W - .5 || y > H - .5) continue;
        for (const [p, q, s] of [[a, b, (1 - x + a) * (1 - y + b)], [a + 1, b, (x - a) * (1 - y + b)], [a, b + 1, (1 - x + a) * (y - b)], [a + 1, b + 1, (x - a) * (y - b)]]) {
          const from = 4 * (max(0, min(H - 1, q)) * W + max(0, min(W - 1, p))), much = s * image.data[from + 3] / 255;
          for (let c = 0; c < 3; c++) data[4 * (j * w + i) + c] += much * (own ? own[c] : max(.012, linear(image.data[from + c] / 255)));
          data[4 * (j * w + i) + 3] += much;
        }
      }
    }
    return grid;
  }
  // The cover of what lies between lines, with `rows` cuts to a cell. Shades and
  // clips of one outline follow each other, so the last ones stay at hand.
  const masks = new Map(), area = shape => {
    const key = shape.fill ?? shape.line, had = masks.get(key);
    if (had && had.sharp === shape.sharp) return had;
    const rings = outlines(shape).map(points => points.map(([x, y]) => [toX(x), toY(y)])), all = rings.flat(), rows = 4;
    const [x0, x1] = [min, max].map(pick => all.reduce((v, p) => pick(v, p[0]), all[0][0])), [y0, y1] = [min, max].map(pick => all.reduce((v, p) => pick(v, p[1]), all[0][1]));
    const first = floor(x0) - 1, low = floor(y0) - 1, W = ceil(x1) - first + 2, H = ceil(y1) - low + 2, data = new Float32Array(W * H), cuts = Array.from({ length: rows * H }, () => []);
    for (const points of rings) for (let k = 0; k < points.length; k++) {
      const a = points[k], b = points[k + 1 === points.length ? 0 : k + 1], [c, d] = a[1] < b[1] ? [a, b] : [b, a], slope = (d[0] - c[0]) / (d[1] - c[1]);
      // Cut `i` lies at the height (i + .5) / rows - .5 above `low`.
      for (let i = ceil((c[1] - low + .5) * rows - .5), end = (d[1] - low + .5) * rows - .5; i < end; i++) cuts[i].push(c[0] - first + slope * ((i + .5) / rows - .5 + low - c[1]));
    }
    cuts.forEach((list, i) => {
      const o = floor(i / rows) * W;
      list.sort((a, b) => a - b);
      for (let k = 0; k + 1 < list.length; k += 2) {
        const l = list[k] + .5, r = list[k + 1] + .5, a = floor(l), b = floor(r);
        if (a === b) data[o + a] += (r - l) / rows;
        else {
          data[o + a] += (a + 1 - l) / rows;
          for (let j = a + 1; j < b; j++) data[o + j] += 1 / rows;
          data[o + b] += (r - b) / rows;
        }
      }
    });
    const mask = { first, low, W, H, data, sharp: shape.sharp };
    if (masks.size > 2) masks.delete(masks.keys().next().value);
    masks.set(key, mask);
    return mask;
  };
  let work = 0;
  for (const [id, shape] of given.shapes.entries()) {
    if ((work += 1) % 12 === 0) yield;
    let box = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (x, y, r) => { box = [min(box[0], x - r), min(box[1], y - r), max(box[2], x + r), max(box[3], y + r)]; };
    const put = (i, j, much) => {
      if (j < 0 || j >= h || much <= 0) return;
      if (wrap) i = (i % w + w) % w;
      else if (i < 0 || i >= w) return;
      if (cover[j * w + i] < much) cover[j * w + i] = much;
    };
    const { circle, r } = shape, lines = shape.fill || (circle && !shape.width) ? [] : outlines(shape);
    if (circle && !shape.width) {
      const x = toX(circle[0]), y = toY(circle[1]), reach = r * scale / cell;
      grow(x, y, reach + 1);
      for (let j = floor(y - reach - 1); j <= y + reach + 1; j++) for (let i = floor(x - reach - 1); i <= x + reach + 1; i++) put(i, j, clamp(reach + .5 - hypot(i - x, j - y)));
    } else if (shape.line || circle) for (const points of lines) for (let k = 1; k < points.length; k++) {
      const [a, b] = [points[k - 1], points[k]], ax = toX(a[0]), ay = toY(a[1]), bx = toX(b[0]) - ax, by = toY(b[1]) - ay, long = bx * bx + by * by || 1e-9;
      const ra = .5 * along(shape.width ?? .4, a[2]) * scale / cell, rb = .5 * along(shape.width ?? .4, b[2]) * scale / cell, reach = max(ra, rb) + 1;
      grow(ax, ay, reach);
      grow(ax + bx, ay + by, reach);
      for (let j = floor(min(ay, ay + by) - reach); j <= max(ay, ay + by) + reach; j++) for (let i = floor(min(ax, ax + bx) - reach); i <= max(ax, ax + bx) + reach; i++) {
        const t = clamp(((i - ax) * bx + (j - ay) * by) / long), wide = ra + (rb - ra) * t, p = i - ax - t * bx, q = j - ay - t * by;
        // A line thinner than a cell covers a part of it.
        if (p * p + q * q < (wide + .5) ** 2) put(i, j, min(1, wide + .5 - sqrt(p * p + q * q)) * min(1, 2 * wide));
      }
    } else {
      const { first, low, W, H, data: mask } = area(shape);
      box = [first, low, first + W - 1, low + H - 1];
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (mask[j * W + i]) put(first + i, low + j, min(1, mask[j * W + i]));
    }
    if (!(box[2] >= box[0])) continue;
    if (shape.clip) {
      const { first, low, W, H, data: mask } = area({ fill: shape.clip });
      for (let j = max(0, floor(box[1])); j <= min(h - 1, box[3]); j++) for (let k = floor(box[0]); k <= box[2]; k++) {
        const i = wrap ? (k % w + w) % w : k, x = k - first, y = j - low;
        if (i >= 0 && i < w && cover[j * w + i]) cover[j * w + i] *= x >= 0 && y >= 0 && x < W && y < H ? min(1, mask[y * W + x]) : 0;
      }
    }
    // Ink goes over what is there. `clear` keeps the skin free, as a tattooist leaves a gap.
    const colour = own ?? inkColour(shape.ink), { shade } = shape, bottom = max(0, floor(box[1])), top = min(h - 1, ceil(box[3])), start = floor(box[0]), end = ceil(box[2]), across = end - start + 1;
    const from = shade?.from, way = shade && [shade.to[0] - from[0], shade.to[1] - from[1]], span = shade && way[0] ** 2 + way[1] ** 2, thick = shade && (DOTS[shade.grain ?? 'pepper'] ?? null);
    // How dense the shading is at a place of the drawing. A list gives steps between.
    const steps = shade && Float32Array.from({ length: 257 }, (_, i) => along(shade.dense, i / 256)), tone = (x, y) => steps[256 * clamp(((x - from[0]) * way[0] + (y - from[1]) * way[1]) / span) + .5 | 0];
    let dots = null;
    if (thick) {
      dots = new Float32Array(across * (top - bottom + 1));
      const { n, x: xs, y: ys } = evenDots(), px = (id * 5.17) % TILE, py = (id * 7.31) % TILE, mean = PI / 4 * ((thick[0] + thick[1]) / 2) ** 2;
      const mm = [(start - left) * cx, (bottom - low) * cell, (end - left) * cx, (top - low) * cell];
      for (let v = floor((mm[1] - py) / TILE); v * TILE + py <= mm[3]; v++) for (let u = floor((mm[0] - px) / TILE); u * TILE + px <= mm[2]; u++) for (let k = 0; k < n; k++) {
        const x = u * TILE + px + xs[k], y = v * TILE + py + ys[k];
        if (x < mm[0] || x > mm[2] || y < mm[1] || y > mm[3]) continue;
        if (k >= min(FULL, tone(x / scale, y / scale)) / mean * TILE * TILE) continue;
        const reach = .5 * (thick[0] + (thick[1] - thick[0]) * ((k * .618034) % 1)) / cell, a = x / cx + left - start, b = y / cell + low - bottom;
        for (let j = max(0, floor(b - reach)); j <= min(top - bottom, b + reach + 1); j++) for (let i = max(0, floor(a - reach)); i <= min(across - 1, a + reach + 1); i++) {
          const much = clamp(reach + .5 - hypot(i - a, j - b)), o = j * across + i;
          if (much > dots[o]) dots[o] = much;
        }
      }
    }
    for (let j = bottom; j <= top; j++) for (let k = start; k <= end; k++) {
      const i = wrap ? (k % w + w) % w : k, o = j * w + i;
      if (i < 0 || i >= w || !cover[o]) continue;
      let much = cover[o] * (shape.opacity ?? 1);
      cover[o] = 0;
      if (shade) {
        const dense = tone((k - left) * cx / scale, (j - low) * cell / scale);
        // Where dots would run into each other, the needle has filled the skin between them.
        much *= dots ? max(dots[(j - bottom) * across + k - start], clamp((dense - FULL) / (.92 - FULL))) : dense;
      }
      if (!much) continue;
      const rest = 1 - much, at = 4 * o;
      if (shape.clear) for (let c = 0; c < 4; c++) data[at + c] *= rest;
      else {
        for (let c = 0; c < 3; c++) data[at + c] = data[at + c] * rest + colour[c] * much;
        data[at + 3] = data[at + 3] * rest + much;
      }
    }
  }
  return grid;
}
