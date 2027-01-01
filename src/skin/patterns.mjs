// Repeating patches of skin in real size. They are laid on the resting surface
// in millimetres, from the two sides that face it most, so pores keep their
// size and spacing on every body and the UV layout doesn't show.
//
// `grain`: slopes of the pores (red, green) and of short, fine grooves
// (blue, alpha).
// `pits`: how deep a point lies in a pore (red) or a furrow (green).
// `marks`: freckles (red) and moles (green), each stored with its rank so that
// a threshold shows as many as wanted, then uneven pigment (blue) and uneven
// blood (alpha) around one half.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping } from 'three';
import { pixels } from '../shared/pixels.mjs';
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

function stamp(out, size, { x, y }, radius, value, combine) {
  const r = Math.ceil(radius * size), cx = x * size, cy = y * size;
  for (let j = floor(cy) - r; j <= floor(cy) + r; j++) for (let i = floor(cx) - r; i <= floor(cx) + r; i++) {
    const dx = (i + .5 - cx) / size, dy = (j + .5 - cy) / size, d = hypot(dx, dy) / radius;
    if (d >= 1) continue;
    const o = ((j % size) + size) % size * size + ((i % size) + size) % size;
    out[o] = combine(out[o], value(d, dx, dy));
  }
}

/** Heights in metres: follicle openings, then the fine lines between them. */
export const grainHeights = size => finish(measuredGrain(size));
function* measuredGrain(size = 512) {
  const pores = new Float32Array(size * size), lines = new Float32Array(size * size), mm = .001 / GRAIN;
  const crowd = yield* clouds(size, 6, 7), flow = yield* clouds(size, 9, 8);
  const near = p => floor(p.y * size) * size + floor(p.x * size) % size;
  // A few deep openings among many shallow ones. The smallest have less
  // depth too, so they don't flash white when a lamp catches their rim.
  for (const [count, scale] of [[30, 1], [51, .55]]) {
    for (const p of scatter(count, count, next => ({ r: (.12 + .22 * next() ** 2) * scale * mm, deep: .2 + .8 * next() ** 2, turn: PI * next() }))) {
      const c = cos(p.turn), s = sin(p.turn), depth = .21 * p.r * GRAIN * p.deep * (1 + .45 * crowd[near(p)]);
      stamp(pores, size, p, 1.9 * p.r, (_, dx, dy) => {
        const u = (dx * c + dy * s) / p.r, v = 1.35 * (dy * c - dx * s) / p.r, d = u * u + v * v;
        return depth * (.88 * d - 1) * exp(-1.65 * d);
      }, (a, b) => a + b);
    }
    yield;
  }
  // Short, tapering grooves. Nearby strokes tend to run together or across
  // one another, but bend independently and die away before forming a net.
  let strokes = 0;
  for (const [count, scale] of [[30, 1], [58, .5]]) {
    for (const p of scatter(count, count + 1, next => ({
      length: (.32 + .75 * next()) * scale * mm, width: (.07 + .06 * next()) * sqrt(scale) * mm,
      turn: (next() < .4 ? 1.25 : 0) + next() - .5, bow: 4 * next() - 2, deep: .25 + .75 * next(),
    }))) {
      const turn = p.turn + 2.5 * flow[near(p)], c = cos(turn), s = sin(turn);
      const depth = 2.4e-5 * scale * p.deep * (1 - .5 * crowd[near(p)]);
      stamp(lines, size, p, p.length, (d, dx, dy) => {
        const u = (dx * c + dy * s) / p.length, v = (dy * c - dx * s) / p.width - p.bow * u * u;
        return -depth * (1 - d * d) ** 2 * exp(-v * v);
      }, min);
      if (++strokes % 128 === 0) yield;
    }
    yield;
  }
  // Soft rises between grooves catch a broader highlight. Overlap them so
  // the skin still rolls gently where no pore or line catches the light.
  for (const p of scatter(41, 12, next => ({ r: (.28 + .36 * next()) * mm, rise: 2.1e-5 * (2 * next() - 1) }))) {
    stamp(lines, size, p, p.r, d => p.rise * (1 - d * d) ** 3, (a, b) => a + b);
    if (++strokes % 256 === 0) yield;
  }
  const soft = yield* clouds(size, 67, 5), rough = yield* clouds(size, 159, 6);
  for (let i = 0; i < lines.length; i++) lines[i] += 9e-6 * soft[i] + 5e-6 * rough[i];
  return [pores, lines];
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

// The patches lie above one another in one picture. An array of layers would be simpler, but some graphics
// drivers read those without anisotropy where a shader brings its own slopes. Each patch goes on
// above and below itself, so that wide pixels see no neighbour. In heights of a patch:
const ROOM = { marks: .5, grain: .125, pits: .125 };
/** Where each patch begins in the picture of `patternTiles` with the fine relief, and how high that is, in heights of a patch. */
export const PATCHES = { marks: ROOM.marks, grain: 1 + 2 * ROOM.marks + ROOM.grain, pits: 2 + 2 * ROOM.marks + 2 * ROOM.grain + ROOM.pits, all: 3 + 2 * (ROOM.marks + ROOM.grain + ROOM.pits) };

function picture(size, height, anisotropy) {
  const texture = new DataTexture(null, size, height);
  texture.name = 'Skin_pattern';
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function stacked(patches, size) {
  const row = 4 * size, data = new Uint8Array(row * size * PATCHES.all);
  for (const [name, patch] of Object.entries(patches)) {
    const first = size * (PATCHES[name] - ROOM[name]);
    for (let j = 0; j < size * (1 + 2 * ROOM[name]); j++) {
      const from = row * ((j + size * (1 - ROOM[name])) % size);
      data.set(patch.subarray(from, from + row), row * (first + j));
    }
  }
  return data;
}

// Slopes and pits of the fine relief.
function* grainPatches(size) {
  const data = new Uint8Array(4 * size * size), pits = new Uint8Array(4 * size * size), step = 2 * GRAIN / size;
  for (const [k, h] of (yield* measuredGrain(size)).entries()) yield* rows(size, j => {
    for (let i = 0; i < size; i++) {
      const o = j * size + i, at = (x, y) => h[(y + size) % size * size + (x + size) % size];
      const code = d => Math.round(127.5 + 127.5 * max(-1, min(1, d / step / RELIEF)));
      pits[4 * o + k] = Math.round(255 * max(0, min(1, -h[o] / 4.5e-5)));
      data[4 * o + 2 * k] = code(at(i + 1, j) - at(i - 1, j));
      data[4 * o + 2 * k + 1] = code(at(i, j + 1) - at(i, j - 1));
    }
  });
  return { grain: data, pits };
}
function* marksPatch(size) {
  const data = new Uint8Array(4 * size * size);
  for (const [k, f] of (yield* measuredMarks(size)).entries()) {
    yield;
    f.forEach((v, o) => data[4 * o + k] = Math.round(255 * max(0, min(1, v))));
  }
  return data;
}
const patterns = [];
/** The marks alone, or with the `fine` relief all patches in one picture: the marks, the slopes of the grain and its pits. */
export function* patternTiles(fine, size = 512) {
  if (patterns[+fine]) return patterns[+fine];
  const texture = picture(size, size * (fine ? PATCHES.all : 1), fine ? 8 : 2); // soft spots need little
  yield* pixels(texture.image, function* () {
    const marks = yield* marksPatch(size);
    return fine ? stacked({ marks, ...yield* grainPatches(size) }, size) : marks;
  });
  return patterns[+fine] ??= texture;
}
