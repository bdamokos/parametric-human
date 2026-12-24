// Repeating patches of skin in real size. They are laid on the resting surface
// in millimetres, from the two sides that face it most, so pores keep their
// size and spacing on every body and the UV layout doesn't show.
//
// `grain`: slopes of the pores (red, green) and of the fine furrows that divide
// skin into cells (blue, alpha).
// `pits`: how deep a point lies in a pore (red) or a furrow (green).
// `marks`: freckles (red) and moles (green), each stored with its rank so that
// a threshold shows as many as wanted, then uneven pigment (blue) and uneven
// blood (alpha) around one half.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, RGFormat } from 'three';
import { finish, rows } from '../shared/pose-grid.mjs';
import { random, smooth } from './chart.mjs';

const { exp, floor, hypot, max, min, PI, sin, cos, sqrt } = Math;
export const GRAIN = .026, MARKS = .117; // metres to one repeat
export const RELIEF = .5;                // slope that a full scale value stands for

// Points on a wrapped square, one in every cell of a loose grid.
function scatter(cells, seed, extra) {
  const next = random(seed), points = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    points.push({ x: (i + .5 + .92 * (next() - .5) + .5 * (j % 2)) / cells, y: (j + .5 + .92 * (next() - .5)) / cells, ...extra(next) });
  }
  return points;
}

// Smooth wrapped noise around zero.
function* clouds(size, cells, seed) {
  const next = random(seed), grid = Float32Array.from({ length: cells * cells }, () => 2 * next() - 1), out = new Float32Array(size * size);
  yield* rows(size, j => {
    for (let i = 0; i < size; i++) {
      const x = i / size * cells, y = j / size * cells, a = floor(x), b = floor(y), u = smooth(0, 1, x - a), v = smooth(0, 1, y - b);
      const at = (p, q) => grid[(q % cells) * cells + p % cells];
      out[j * size + i] = (at(a, b) * (1 - u) + at(a + 1, b) * u) * (1 - v) + (at(a, b + 1) * (1 - u) + at(a + 1, b + 1) * u) * v;
    }
  });
  yield;
  return out;
}

// Furrows are the borders between the nearest two cell centres. Each cell lies a
// little askew, by `tilt` widths of a cell, which breaks a highlight into grains.
function* cells(size, count, seed, width, tilt) {
  const points = scatter(count, seed, next => ({ lift: next(), a: 2 * next() - 1, b: 2 * next() - 1 })), grid = Array.from({ length: count * count }, () => []);
  // Places in units of a grid cell. Copies beyond the edge make the patch wrap.
  for (const { x, y, lift, a, b } of points) for (const u of [-1, 0, 1]) for (const v of [-1, 0, 1]) {
    const px = (x + u) * count, py = (y + v) * count;
    for (let q = floor(py) - 2; q <= floor(py) + 2; q++) for (let p = floor(px) - 2; p <= floor(px) + 2; p++) {
      if (q >= 0 && q < count && p >= 0 && p < count) grid[q * count + p].push(px, py, lift, a, b);
    }
  }
  const out = new Float32Array(size * size);
  yield* rows(size, j => {
    for (let i = 0; i < size; i++) {
      const x = (i + .5) / size * count, y = (j + .5) / size * count, near = grid[floor(y) * count + floor(x)];
      let first = 99, second = 99, lift = 0, lean = 0;
      for (let k = 0; k < near.length; k += 5) {
        const dx = near[k] - x, dy = near[k + 1] - y, d = dx * dx + dy * dy;
        if (d < first) {
          second = first;
          first = d;
          lift = near[k + 2];
          lean = -dx * near[k + 3] - dy * near[k + 4];
        } else if (d < second) second = d;
      }
      const border = sqrt(second) - sqrt(first);
      out[j * size + i] = (border < 3 * width ? -exp(-((border / width) ** 2)) : 0) + (.25 * lift + tilt * lean) * smooth(0, .5, border);
    }
  }, 2 * size);
  yield;
  return out;
}

function stamp(out, size, { x, y }, radius, value, combine) {
  const r = Math.ceil(radius * size), cx = x * size, cy = y * size;
  for (let j = floor(cy) - r; j <= floor(cy) + r; j++) for (let i = floor(cx) - r; i <= floor(cx) + r; i++) {
    const dx = (i + .5 - cx) / size, dy = (j + .5 - cy) / size, d = hypot(dx, dy) / radius;
    if (d >= 1) continue;
    const o = ((j % size) + size) % size * size + ((i % size) + size) % size;
    out[o] = combine(out[o], value(d, dx, dy));
  }
}

/** Heights in metres: pores, and furrows of both sizes. */
export const grainHeights = size => finish(measuredGrain(size));
function* measuredGrain(size = 512) {
  const pores = new Float32Array(size * size), mm = .001 / GRAIN;
  const soft = yield* clouds(size, 60, 5), rough = yield* clouds(size, 150, 6);
  // Few pores are deep. They crowd in places, and most are hardly there.
  const crowd = yield* clouds(size, 6, 7);
  for (const p of scatter(30, 3, next => ({ r: (.07 + .27 * next() ** 2.4) * mm, deep: .12 + .88 * next() ** 1.7, turn: PI * next() }))) {
    const c = cos(p.turn), s = sin(p.turn), near = (floor(p.y * size) + size) % size * size + (floor(p.x * size) + size) % size;
    const deep = p.deep * (1 + .35 * crowd[near]);
    // A pit, a little longer than wide.
    stamp(pores, size, p, 1.9 * p.r, (d, dx, dy) => {
      const e = hypot(dx * c + dy * s, 1.35 * (dy * c - dx * s)) / p.r;
      return -deep * exp(-1.4 * e * e);
    }, (a, b) => a + b);
  }
  yield;
  // Furrows fade in and out, so no cell is closed all round.
  const wide = yield* cells(size, 24, 8, .2, 1.1), fine = yield* cells(size, 60, 9, .26, 1.8), fade = yield* clouds(size, 34, 10);
  const a = new Float32Array(size * size), b = new Float32Array(size * size);
  for (let o = 0; o < a.length; o++) {
    a[o] = 6.5e-5 * pores[o] + 7e-6 * soft[o] + 3.5e-6 * rough[o];
    b[o] = 4e-5 * wide[o] * max(.15, .8 + .7 * fade[o] + .25 * soft[o]) + 1.3e-5 * fine[o] * max(.4, .9 + .5 * soft[o]);
  }
  return [a, b];
}

/** Freckles, moles and unevenness, each from 0 to 1. */
export const markFields = size => finish(measuredMarks(size));
function* measuredMarks(size = 512) {
  const mm = .001 / MARKS, freckles = new Float32Array(size * size), moles = new Float32Array(size * size);
  const edge = yield* clouds(size, 90, 21), top = (a, b) => max(a, b);
  const wobble = (x, y) => .22 * edge[(floor(y * size) % size + size) % size * size + (floor(x * size) % size + size) % size];
  // Most freckles are faint and small, and they crowd together in places.
  const crowd = yield* clouds(size, 11, 22);
  for (const p of scatter(62, 14, next => ({ r: (.3 + .75 * next() ** 3) * mm, rank: next(), faint: .35 + .65 * next() }))) {
    const rank = p.rank * (.72 + .28 * crowd[(floor(p.y * size) + size) % size * size + (floor(p.x * size) + size) % size]);
    stamp(freckles, size, p, 1.9 * p.r, (d, dx, dy) => (.1 + .9 * rank) * (1 - (1 - p.faint) * .35) * smooth(1.45, .1, 1.9 * d + wobble(p.x + dx, p.y + dy)), top);
  }
  for (const p of scatter(4, 31, next => ({ r: (.7 + 1.1 * next() ** 2) * mm, rank: next() }))) {
    stamp(moles, size, p, 1.4 * p.r, (d, dx, dy) => (.12 + .88 * p.rank) * smooth(1.12, .4, 1.4 * d + 1.1 * wobble(p.x + dx, p.y + dy)), top);
  }
  yield;
  const a = yield* clouds(size, 9, 41), b = yield* clouds(size, 26, 42), c = yield* clouds(size, 13, 43), e = yield* clouds(size, 40, 44);
  const pigment = a.map((v, o) => .5 + .3 * v + .2 * b[o]), blood = c.map((v, o) => .5 + .28 * v + .22 * e[o]);
  return [freckles, moles, pigment, blood];
}

function tile(data, size, format = RGBAFormat, anisotropy = 8) {
  const texture = new DataTexture(data, size, size, format);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

let grain, marks;
/** Slopes and pits of the fine relief. */
export function* grainTile(size = 512) {
  if (grain) return grain;
  const data = new Uint8Array(4 * size * size), pits = new Uint8Array(2 * size * size), step = 2 * GRAIN / size;
  for (const [k, h] of (yield* measuredGrain(size)).entries()) yield* rows(size, j => {
    for (let i = 0; i < size; i++) {
      const o = j * size + i, at = (x, y) => h[(y + size) % size * size + (x + size) % size];
      const code = d => Math.round(127.5 + 127.5 * max(-1, min(1, d / step / RELIEF)));
      pits[2 * o + k] = Math.round(255 * max(0, min(1, -h[o] / 4.5e-5)));
      data[4 * o + 2 * k] = code(at(i + 1, j) - at(i - 1, j));
      data[4 * o + 2 * k + 1] = code(at(i, j + 1) - at(i, j - 1));
    }
  });
  return grain ??= { slopes: tile(data, size), pits: tile(pits, size, RGFormat) };
}
export function* marksTile(size = 512) {
  if (marks) return marks;
  const data = new Uint8Array(4 * size * size);
  for (const [k, f] of (yield* measuredMarks(size)).entries()) {
    yield;
    f.forEach((v, o) => data[4 * o + k] = Math.round(255 * max(0, min(1, v))));
  }
  return marks ??= tile(data, size, RGBAFormat, 2); // soft spots need little
}
