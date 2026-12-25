// The pictures of a look. The skin shader already reads one picture of the face, the
// heights of its creases. A look puts that into an array texture and its own pictures
// behind it, so make-up takes neither a texture unit nor a vertex attribute.
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBAFormat } from 'three';
import { plain } from '../geometry.mjs';
import { AXIS, chartAt, SPAN, TOP, WINDOW } from '../skin/chart.mjs';
import { raster } from '../skin/raster.mjs';
import { COVER, FILM, HEIGHT, ROUGH, SHINE, SIZE } from './film.mjs';
import { lidded, restOf } from './guides.mjs';
import { RELIEF } from './lips.mjs';

const { max, min, round, sqrt } = Math;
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
      // Roots keep the steps between dark colours small.
      for (let c = 0; c < 3; c++) data[a + c] = code(sqrt(max(0, film[c])));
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
