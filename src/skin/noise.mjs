// Smooth noise around zero for paint on skin, without a grid to store.
import { smooth } from './chart.mjs';

const { abs, floor, imul } = Math, lerp = (a, b, t) => a + (b - a) * t;

/** A number from -1 to 1 for each cell of a grid. */
export const hash = (x, y, seed) => {
  let h = imul(x, 374761393) ^ imul(y, 668265263) ^ imul(seed, 1274126177);
  h = imul(h ^ h >>> 13, 1103515245);
  return ((h ^ h >>> 16) >>> 0) / 2147483648 - 1;
};
export function noise(x, y, seed) {
  const a = floor(x), b = floor(y), u = smooth(0, 1, x - a), v = smooth(0, 1, y - b);
  return lerp(lerp(hash(a, b, seed), hash(a + 1, b, seed), u), lerp(hash(a, b + 1, seed), hash(a + 1, b + 1, seed), u), v);
}
/** Three sizes of noise together. */
export const rough = (x, y, seed) => .57 * noise(x, y, seed) + .28 * noise(2.1 * x + 7, 2.1 * y, seed + 1) + .15 * noise(4.3 * x, 4.3 * y + 3, seed + 2);
/** Fine creases of thin skin: narrow valleys that run mostly along x and cross here and there. From 0 down to about -1.6. */
export const crinkle = (x, y, seed) => -smooth(.26, 0, abs(noise(x / 2.6, y / .85, seed))) - .6 * smooth(.2, 0, abs(noise((x + .7 * y) / 1.1, (y - .5 * x) / 2.4, seed + 1)));
/** Noise in space, for paint that follows skin round a limb. */
export function cloud(x, y, z, seed) {
  const c = floor(z), w = smooth(0, 1, z - c);
  return lerp(noise(x, y, seed + 101 * c), noise(x, y, seed + 101 * c + 101), w);
}
