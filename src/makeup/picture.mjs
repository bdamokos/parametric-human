// The pictures of a look. The skin shader already reads one picture of the face, the
// heights of its creases. A look puts that into an array texture and its own pictures
// behind it, so make-up takes neither a texture unit nor a vertex attribute.
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBAFormat, Source } from 'three';
import { plain } from '../geometry.mjs';
import { AXIS, chartAt, SPAN, TOP, WINDOW } from '../skin/chart.mjs';
import { raster } from '../skin/raster.mjs';
import { COVER, FILM, HEIGHT, ROUGH, SHINE, SIZE } from './film.mjs';
import { lidded, restOf } from './guides.mjs';
import { RELIEF } from './lips.mjs';

const { ceil, floor, max, min, round, sqrt } = Math;
const square = (s, y, half) => ({ u: TOP + SPAN * (y - half), v: AXIS - SPAN * (s + half), size: 2 * SPAN * half });
/** The parts of the face map that get a picture: all of it, each eye and the lips, sharper from one to the next. */
export const WINDOWS = Object.freeze({ face: { ...WINDOW }, eye_l: square(.125, .335, .115), eye_r: square(-.125, .335, .115), lips: square(0, .582, .098) });

const code = x => round(255 * max(0, min(1, x)));

/**
 * Paint a look. `painters` lists the window of each part and what paints it, called with
 * the place on the flat map, the point in metres and the film to add to. Two layers go
 * to every part: colour and cover, then roughness, film, shine and height.
 */
export function lookTexture(mesh, painters, width) {
  const { attributes: { uv }, index } = mesh.geometry, rest = plain(restOf(mesh)), lids = painters.some(({ eyes }) => eyes) && lidded(mesh), texels = width * width, data = new Uint8Array(4 * texels * (1 + 2 * painters.length)), film = new Float64Array(SIZE), p = [0, 0, 0];
  painters.forEach(({ window, paint, eyes }, part) => {
    const points = eyes ? lids : rest;
    const first = 4 * texels * (1 + 2 * part), second = first + 4 * texels;
    for (let i = 3; i < 4 * texels; i += 4) data[second + i] = 128;
    raster(uv, index.array, window, width, (at, t, w) => {
      const u = window.u + (at % width + .5) / width * window.size, v = window.v + (Math.floor(at / width) + .5) / width * window.size, [s, y] = chartAt(u, v);
      p[0] = p[1] = p[2] = 0;
      for (let k = 0; k < 3; k++) {
        const from = 3 * t[k];
        for (let c = 0; c < 3; c++) p[c] += w[k] * points[from + c];
      }
      film.fill(0);
      paint(s, y, p, film);
      const a = first + 4 * at, b = second + 4 * at;
      // The root of a colour keeps the steps between dark ones small. Weighed by its cover, it can be averaged.
      for (let c = 0; c < 3; c++) data[a + c] = code(sqrt(max(0, film[c]) * film[COVER]));
      data[a + 3] = code(film[COVER]);
      data[b] = code(film[ROUGH]);
      data[b + 1] = code(film[FILM]);
      data[b + 2] = code(film[SHINE]);
      data[b + 3] = round(128 + 127 * max(-1, min(1, film[HEIGHT] / RELIEF)));
    });
  });
  const texture = new DataArrayTexture(data, width, width, 1 + 2 * painters.length);
  Object.assign(texture, { name: 'Makeup', format: RGBAFormat, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8, colorSpace: NoColorSpace, needsUpdate: true });
  return texture;
}

/** Copy the heights of the creases into the first layer, as a mean over each texel. */
export function addHeights(texture, { image: { data: from, width: size } }) {
  const { data, width } = texture.image, by = size / width, count = by * by;
  for (let j = 0; j < width; j++) for (let i = 0; i < width; i++) for (let c = 0; c < 2; c++) {
    let sum = 0;
    for (let y = 0; y < by; y++) for (let x = 0; x < by; x++) sum += from[2 * ((j * by + y) * size + i * by + x) + c];
    data[4 * (j * width + i) + c] = round(sum / count);
  }
  texture.needsUpdate = true;
}

const decoded = Float32Array.from({ length: 256 }, (_, i) => (i /= 255) <= .04045 ? i / 12.92 : ((i + .055) / 1.055) ** 2.4);
const encoded = x => round(255 * ((x = max(0, min(1, x))) <= .0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - .055));

/** The colours of a look over a whole map of the skin, for exports and crowds. The map itself stays as it is. */
export function paintOver(map, texture, painters, skin) {
  const { width, height } = map.image, data = map.image.data.slice(), channels = data.length / (width * height), { data: from, width: size } = texture.image, light = skin[0] * .3 + skin[1] * .6 + skin[2] * .1, sum = [0, 0, 0, 0];
  painters.forEach(({ window: { u, v, size: wide }, lips }, part) => {
    const layer = 4 * size * size * (1 + 2 * part), step = size / wide;
    for (let y = floor(v * height); y < (v + wide) * height; y++) for (let x = floor(u * width); x < (u + wide) * width; x++) {
      // The mean of the texels below this one.
      const x0 = max(0, floor((x / width - u) * step)), x1 = min(size, max(x0 + 1, ceil(((x + 1) / width - u) * step))), y0 = max(0, floor((y / height - v) * step)), y1 = min(size, max(y0 + 1, ceil(((y + 1) / height - v) * step)));
      sum.fill(0);
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
        const at = layer + 4 * (j * size + i), alpha = from[at + 3];
        if (alpha) for (let c = 0; c < 4; c++) sum[c] += c < 3 ? from[at + c] ** 2 / alpha / 255 : alpha / 255;
      }
      const count = (x1 - x0) * (y1 - y0), cover = sum[3] / count, at = channels * (y * width + x);
      if (!(cover > 0)) continue;
      const below = [0, 1, 2].map(c => decoded[data[at + c]]), spots = lips ? 1 : .7 + .3 * max(.55, min(1.35, (below[0] * .3 + below[1] * .6 + below[2] * .1) / max(1e-4, light)));
      for (let c = 0; c < 3; c++) data[at + c] = encoded(below[c] * (1 - cover) + sum[c] / count * spots);
    }
  });
  const out = map.clone();
  out.source = new Source({ ...map.image, data });
  out.userData = map.userData;
  out.needsUpdate = true;
  return out;
}
