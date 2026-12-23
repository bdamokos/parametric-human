// Pictures on fingernails. A picture is laid on the curved plate as a sticker
// would be, in real millimetres along its surface, so a circle stays a circle.
// Artwork drawn one to one on the template of a nail fills that nail instead.
import { SRGBColorSpace } from 'three';
import { finite } from '../math.mjs';
import { readTexture } from '../shared/read.mjs';
import { DIGITS } from '../shared/hand-model.mjs';

const { max, min, abs, hypot, floor, ceil, sin, cos, PI } = Math;
const fits = ['cover', 'contain', 'plate'];
const linear = Float32Array.from({ length: 256 }, (_, i) => { const x = i / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; });
export const NAILS = ['l', 'r'].flatMap(side => DIGITS.map(digit => digit + '_' + side));

// One picture for every nail, one across each hand, or one for each name:
// `thumb` for both hands, `thumb_l` for one, `all` for the rest.
export function readPictures(given) {
  if (given === undefined || given === null) return null;
  const one = (picture, name) => {
    const { image, fit = 'cover', at = [0, 0], scale = 1, turn = 0, across = 'nail', ...unknown } = picture?.isTexture ? { image: picture } : picture ?? {};
    const where = `nails.pictures${name && '.' + name}`;
    if (!image?.isTexture) throw new TypeError(`Expected a three.js texture in ${where}`);
    for (const key of Object.keys(unknown)) throw new RangeError(`Unknown ${where}.${key}`);
    if (!fits.includes(fit)) throw new RangeError(`Expected ${where}.fit as ${fits.join(', ')}`);
    if (across !== 'nail' && across !== 'hand') throw new RangeError(`Expected ${where}.across as nail or hand`);
    if (across === 'hand' && fit === 'plate') throw new RangeError(`${where} cannot be drawn on one nail and lie across the hand`);
    if (!Array.isArray(at) || at.length !== 2) throw new TypeError(`Expected ${where}.at as [across, along] in millimetres`);
    at.forEach(x => finite(x, where + '.at'));
    finite(turn, where + '.turn');
    if (!(scale > 0)) throw new RangeError(`Expected ${where}.scale above 0`);
    return { image, fit, at, scale, turn, across };
  };
  if (given.isTexture || given.image) { const all = one(given, ''); return Object.fromEntries(NAILS.map(name => [name, all])); }
  for (const name of Object.keys(given)) if (name !== 'all' && !DIGITS.includes(name) && !NAILS.includes(name)) throw new RangeError('Unknown nail ' + name);
  const read = Object.fromEntries(Object.entries(given).map(([name, picture]) => [name, one(picture, name)]));
  return Object.fromEntries(NAILS.map(name => [name, read[name] ?? read[name.slice(0, -2)] ?? read.all]).filter(([, picture]) => picture));
}

// Lengths over the curved plate, in millimetres: from the middle line to the
// side at `u`, and from the cuticle along the middle to `y`.
export function plateLengths({ base, end, wide, over }, millimetre, steps = 48) {
  const along = new Float64Array(steps + 1), dy = (end - base) / steps;
  for (let j = 1; j <= steps; j++) along[j] = along[j - 1] + millimetre * hypot(dy, over(0, base + j * dy) - over(0, base + (j - 1) * dy));
  const arc = y => {
    const half = [1, -1].map(side => {
      const sums = new Float64Array(steps + 1);
      for (let i = 1; i <= steps; i++) sums[i] = sums[i - 1] + millimetre * hypot(wide(y) / steps, over(side * i / steps, y) - over(side * (i - 1) / steps, y));
      return sums;
    });
    return u => { const x = min(1, abs(u)) * steps, i = min(steps - 1, floor(x)), sums = half[u < 0 ? 1 : 0]; return (u < 0 ? -1 : 1) * (sums[i] + (x - i) * (sums[i + 1] - sums[i])); };
  };
  const down = y => { const x = max(0, min(1, (y - base) / (end - base))) * steps, i = min(steps - 1, floor(x)); return along[i] + (x - i) * (along[i + 1] - along[i]); };
  let left = 0, right = 0;
  for (let j = 0; j <= 12; j++) { const at = arc(base + (end - base) * j / 12); left = min(left, at(-1)); right = max(right, at(1)); }
  return { arc, down, length: along[steps], left, right, width: right - left };
}

// Smaller copies, each half the size, so that a large picture does not flicker.
function copies(texture) {
  const { width, height, channels, data, color_space } = readTexture(texture), first = new Float32Array(4 * width * height);
  const level = data instanceof Float32Array ? x => x : color_space === 'srgb' || texture.colorSpace === SRGBColorSpace ? x => linear[x] : x => x / 255;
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

// `plates` holds the lengths of the nails by name. Returns paint(name) or null,
// and paint(X, Y, out) in millimetres of that nail: colour times alpha, alpha.
export function layPictures(pictures, plates, texel) {
  const read = new Map();
  return name => {
    const picture = pictures?.[name];
    if (!picture) return null;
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
