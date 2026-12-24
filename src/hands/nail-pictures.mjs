// Pictures on fingernails. A picture is laid on the curved plate as a sticker
// would be, in real millimetres along its surface, so a circle stays a circle.
// Artwork drawn one to one on the template of a nail fills that nail instead.
import { LinearSRGBColorSpace } from 'three';
import { finite } from '../math.mjs';
import { readTexture } from '../shared/read.mjs';
import { DIGITS } from '../shared/hand-model.mjs';

const { max, min, floor, ceil, sin, cos, PI } = Math;
const fits = ['cover', 'contain', 'plate'];
const linear = Float32Array.from({ length: 256 }, (_, i) => { const x = i / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; });

// A texture, or { image, fit, at, scale, turn, across }.
export function readPicture(given, where) {
  const { image, fit = 'cover', at = [0, 0], scale = 1, turn = 0, across = 'nail', ...unknown } = given?.isTexture ? { image: given } : given ?? {};
  if (!image?.isTexture) throw new TypeError(`Expected a three.js texture in ${where}`);
  for (const key of Object.keys(unknown)) throw new RangeError(`Unknown ${where}.${key}. Expected image, fit, at, scale, turn or across`);
  if (!fits.includes(fit)) throw new RangeError(`Expected ${where}.fit as ${fits.join(', ')}`);
  if (across !== 'nail' && across !== 'hand') throw new RangeError(`Expected ${where}.across as nail or hand`);
  if (across === 'hand' && fit === 'plate') throw new RangeError(`${where} cannot be drawn on one nail and lie across the hand`);
  if (!Array.isArray(at) || at.length !== 2) throw new TypeError(`Expected ${where}.at as [across, along] in millimetres`);
  at.forEach(x => finite(x, where + '.at'));
  finite(turn, where + '.turn');
  if (!(finite(scale, where + '.scale') > 0)) throw new RangeError(`Expected ${where}.scale above 0`);
  return { image, fit, at, scale, turn, across };
}

// Smaller copies, each half the size, so that a large picture does not flicker.
function copies(texture) {
  const { width, height, data } = readTexture(texture), channels = data.length / (width * height), first = new Float32Array(4 * width * height);
  // A picture file that nobody gave a colour space holds display colours.
  const level = data instanceof Float32Array ? x => x : texture.colorSpace === LinearSRGBColorSpace ? x => x / 255 : x => linear[x];
  for (let i = 0; i < width * height; i++) {
    const alpha = channels === 4 ? data instanceof Float32Array ? data[4 * i + 3] : data[4 * i + 3] / 255 : 1;
    for (let k = 0; k < 3; k++) first[4 * i + k] = alpha * level(data[channels * i + (channels === 1 ? 0 : k)] ?? 0);
    first[4 * i + 3] = alpha;
  }
  const list = [{ width, height, data: first }];
  while (list.at(-1).width > 8 && list.at(-1).height > 8) {
    const { width: w, height: h, data: from } = list.at(-1), W = w >> 1, H = h >> 1, to = new Float32Array(4 * W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let k = 0; k < 4; k++)
      to[4 * (y * W + x) + k] = .25 * (from[4 * (2 * y * w + 2 * x) + k] + from[4 * (2 * y * w + 2 * x + 1) + k] + from[4 * ((2 * y + 1) * w + 2 * x) + k] + from[4 * ((2 * y + 1) * w + 2 * x + 1) + k]);
    list.push({ width: W, height: H, data: to });
  }
  return list;
}

// `plates` holds the size of each nail laid flat, in millimetres: how far it
// reaches to the `left` and `right` of its middle line, its `width` and `length`.
// Returns paint(name, picture), and that paint(X, Y, out) in millimetres of the
// nail: colour times alpha, alpha.
export function layPictures(plates, texel) {
  const read = new Map();
  return (name, picture) => {
    const { image, fit, at, scale, turn, across } = picture;
    if (!read.has(image)) read.set(image, copies(image));
    const levels = read.get(image), [{ width, height }] = levels;
    let box = plates[name], centre = .5 * (box.left + box.right);
    if (across === 'hand') {
      // Side by side as they lie on a table, seen from above.
      const row = DIGITS.map(digit => digit + name.slice(-2));
      if (name.endsWith('_l')) row.reverse();
      const widths = row.map(key => plates[key].width), before = widths.slice(0, row.indexOf(name)).reduce((a, b) => a + b, 0), total = widths.reduce((a, b) => a + b, 0);
      centre += .5 * total - before - .5 * box.width;
      box = { width: total, length: max(...row.map(key => plates[key].length)) };
    }
    const [sx, sy] = fit === 'plate' ? [box.width / width, box.length / height] : Array(2).fill((fit === 'cover' ? max : min)(box.width / width, box.length / height));
    const size = [sx * scale, sy * scale], c = cos(turn * PI / 180), s = sin(turn * PI / 180), middle = .5 * box.length;
    const level = levels[min(levels.length - 1, max(0, ceil(Math.log2(texel / max(...size)) - .5)))], { width: w, height: h, data } = level;
    const pixel = (x, y, k) => x < 0 || y < 0 || x >= w || y >= h ? 0 : data[4 * (y * w + x) + k];
    return (X, Y, out) => {
      const dx = X - centre - at[0], dy = Y - middle - at[1];
      const x = ((c * dx + s * dy) / (size[0] * width) + .5) * w - .5, y = ((c * dy - s * dx) / (size[1] * height) + .5) * h - .5, i = floor(x), j = floor(y), a = x - i, b = y - j;
      for (let k = 0; k < 4; k++) out[k] = (1 - b) * ((1 - a) * pixel(i, j, k) + a * pixel(i + 1, j, k)) + b * ((1 - a) * pixel(i, j + 1, k) + a * pixel(i + 1, j + 1, k));
      return out;
    };
  };
}
