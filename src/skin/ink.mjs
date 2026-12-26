// Tattoos: ink in the dermis, under the pigment, pores and shine of the skin.
//
// A drawing becomes a grid in millimetres that holds how much of each cell the
// ink covers and the light that comes back from it, already multiplied by the
// cover (ink-draw.mjs). Years and a laser change that grid (ink-wear.mjs). Each vertex of
// the skin knows its place in the drawing (ink-map.mjs). The rest of the skin
// reaches all of it through `tattooing`, at the end.
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, Vector3, Vector4 } from 'three';
import { expectOptions } from '../shared/options.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { smooth } from './chart.mjs';
import { drawing, inkColour, strokes } from './ink-draw.mjs';
import { ageing, around, blur, clearing, flakes, soreness } from './ink-wear.mjs';
import { corners, inkWindows, limbOf, placeInk, scanInk } from './ink-map.mjs';
import { middlePlaces, pairedPlaces } from './places.mjs';
import { tattooArt } from './tattoo-art.mjs';

const { abs, ceil, exp, floor, hypot, max, min } = Math;
const FAR = 35;     // millimetres from which a tattoo shows on a coarse body
const FULL = 65535; // full cover, or all light, in a finished grid
const clamp = x => max(0, min(1, x));
export { inkWindows, placeInk } from './ink-map.mjs';
export { ageInk, clearInk, spreadOf } from './ink-wear.mjs';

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
    // Where ink is packed, enough of it lies high in the skin.
    const thin = 1 - .65 * smooth(.35, .9, a);
    for (let c = 0; c < 3; c++) out[o + c] = FULL * clamp(data[o + c] + a * dark * (VEIL[c] + DEEP[c] * deep * thin)) + .5;
    out[o + 3] = FULL * clamp(a) + .5;
  }
  return { ...grid, data: out };
}

// Dry skin over the ink, and over the skin between its dots, scatters light.
const DRY = [.42, .46, .54];
function loosen({ data }, dry, much) {
  for (let i = 0, o = 0; i < dry.length; i++, o += 4) if (dry[i]) {
    const f = much * dry[i];
    for (let c = 0; c < 3; c++) data[o + c] += f * (DRY[c] * FULL - data[o + c]);
    data[o + 3] += f * (FULL - data[o + 3]);
  }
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
    yield;
    const dry = heals > 0 ? flakes(aged, own) : null;
    if (dry) loosen(grid, dry, heals);
    // What the needle did to the skin reaches a little further than the ink, and so do the spots of a laser.
    const edge = heals || tattoo.removal ? scaled(tattoo.removal ? around(pen, 2.2) : soreness(pen, own), 255, Uint8Array) : null;
    out.push({ tattoo, seed: own, grid, heals, touched: edge && { ...pen, data: edge }, film: dry && { ...aged, data: dry } });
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
  for (const { tattoo, grid, heals, touched, film } of drawn) {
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
      out[0] -= gone * min(1, 2 * much) * (.06 + .12 * melanin);
      out[1] += .33 * heals * much;
      // Skin that heals is swollen and tight.
      out[3] += 1.2e-4 * heals * much;
      out[5] += .4 * gone * much + .85 * heals * min(1, 3 * much);
      if (!heals || !sample(grid, x, y, v)) return;
      const inked = v[3] / FULL;
      // Dry skin is dull and stands a little higher than the smooth new skin where it has torn off.
      const dry = min(1, sample(film, x, y, v, 1) ? 4 * v[0] : 0);
      out[3] += 5e-5 * heals * dry;
      out[4] += heals * (.1 * inked * (1 - dry) - .3 * dry);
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
  // Pictures overlap. The one whose edge is farthest away has ink all around this place.
  int best = -1; float most = 0.0;
  for (int i = 0; i < SKIN_INK; i++) {
    vec4 part = skinInkParts[i];
    vec2 q = (at - part.xy) * part.zw, room = min(q, 1.0 - q) / part.zw;
    float inside = min(room.x, room.y);
    if (inside > most) { most = inside; best = i; }
  }
  if (best < 0) return vec4(0.0);
  vec4 part = skinInkParts[best];
  // Where the skin turns away a pixel sees a long, thin strip of the map, at any angle to it.
  // Graphics chips differ in how they filter that, so the strip is read in steps along its length.
  float a = gx.x * gx.x + gy.x * gy.x, b = gx.x * gx.y + gy.x * gy.y, c = gx.y * gx.y + gy.y * gy.y, m = 0.5 * (a + c), d = length(vec2(0.5 * (a - c), b));
  vec2 way = a > c ? vec2(m + d - c, b) : vec2(b, m + d - a);
  way = dot(way, way) > 0.0 ? normalize(way) : vec2(1.0, 0.0);
  float wide = sqrt(m + d), thin = max(sqrt(max(0.0, m - d)), 0.1 * wide), n = clamp(ceil(wide / max(thin, 1e-9) - 0.2), 1.0, 10.0);
  vec2 sx = way * wide / n * part.zw, sy = vec2(-way.y, way.x) * thin * part.zw, q = (at - part.xy) * part.zw;
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 10; i++) {
    if (float(i) >= n) break;
    sum += textureGrad(${map}, vec3(q + (float(i) + 0.5 - 0.5 * n) * sx, float(${2 * own} + best)), sx, sy);
  }
  return sum / n;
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
