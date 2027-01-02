// Folds that gather in the lap, at the hips and behind the knees of a sitter.
// scripts/bake-lap-folds.mjs buckles the cloth of a seated pair of trousers over
// its smooth shape once and stores how far each spot moves, by its place on the
// flat pattern. The bends of the hips and the knees then call the folds up.
import { MathUtils } from 'three';

const { lerp, smoothstep } = MathUtils;
const { cos, floor, max, min, sin } = Math;

// Courses above the fork, along the thigh and over the knee, and wales round a leg.
export const net = { rise: 14, thigh: 30, shin: 16, round: 64, below: .19 };
export const courses = net.rise + net.thigh + net.shin + 1;
// Metres of one stored step.
export const unit = .00016;

// The course of a depth below the belt.
export function courseAt(d, { fork, cap }) {
  if (d < fork) return net.rise * max(0, d) / fork;
  if (d < cap) return net.rise + net.thigh * (d - fork) / (cap - fork);
  return net.rise + net.thigh + net.shin * min(1, (d - cap) / net.below);
}

// The limb that a spot goes with: how much of the turn of the thigh and of the
// knee it has made, in radians, as seen from the pelvis.
export const turnOf = (d, { fork, cap }) => [smoothstep(d, .45 * fork, fork + .05), smoothstep(d, cap - .07, cap + .07)];
export function carry(out, x, y, z, angle) {
  const c = cos(angle), s = sin(angle);
  return out.set(x, c * y + s * z, c * z - s * y);
}
// How far the folds are out at a spot, from the bends of its own leg.
export const calledUp = (raise, bend, d, { cap }) => lerp(raise, bend, smoothstep(d, cap - .17, cap - .05));

let stored, nets;
export function useLapFoldData(data) {
  if (stored === data) return;
  stored = data;
  nets = null;
}

// A letter for each value: how far it is from what its neighbours on the ring and on the
// course above make of it. Those letters are nearly all the same few, which packs well.
export const zero = 79, guess = (values, k) => (values[k - 3] ?? 0) + (values[k - 3 * net.round] ?? 0) - (values[k - 3 * net.round - 3] ?? 0);
export function unpacked(text) {
  const values = new Int8Array(text.length);
  for (let k = 0; k < values.length; k++) values[k] = text.charCodeAt(k) - zero + guess(values, k);
  return values;
}

function read() {
  if (nets) return nets;
  const values = unpacked(stored), size = 3 * courses * net.round;
  return nets = [values.subarray(0, size), values.subarray(size, 2 * size)];
}
// The same folds seen in a mirror, so that not every pair of trousers creases alike.
export const mirrored = ({ style }) => style === 'linen' || style === 'pleated';
// Displacement of a spot of one leg in the frame of its limb, or null.
export function lapFold(side, t, d, fit, flip) {
  if (!stored) return null;
  const values = read()[flip ? 1 - side : side], y = courseAt(d, fit), x = (t + 1) * net.round / 4;
  const j = min(courses - 2, floor(y)), i = floor(x), out = [0, 0, 0];
  if (y >= courses - 1) return null;
  for (const [row, a] of [[j, 1 - y + j], [j + 1, y - j]]) for (const [col, b] of [[i, 1 - x + i], [i + 1, x - i]]) {
    const k = 3 * (row * net.round + (col + net.round) % net.round), w = a * b * unit;
    for (let c = 0; c < 3; c++) out[c] += w * values[k + c];
  }
  if (flip) out[0] = -out[0];
  return Math.hypot(...out) > 1e-5 ? out : null;
}

// Pressed wool, heavy knits, stiff denim and the room of a wide or short leg fold less
// than the cotton of chinos.
const softness = { linen: .85, pleated: .95, dinner: .9, jogger: .9, denim: .85, bermuda: .8, track: .8 };
export const lapDepth = ({ style }) => softness[style] ?? 1;

// What lies on the cloth keeps it flat: the patch pocket on the thigh of cargo
// trousers and the skirts of a long coat. So does the turned hem of shorts.
const between = (v, a, b, c, d) => smoothstep(v, a, b) * (1 - smoothstep(v, c, d));
export function laidFlat(t, d, { style }, { coat, fork, hem, shorts }) {
  const patch = style === 'cargo' ? .92 * between(t, .2, .45, 1.3, 1.55) * between(d, .17, .22, .47, .53) : 0;
  const free = shorts ? 1 - smoothstep(d, hem - .15, hem - .05) : 1;
  return free * (1 - patch) * (coat ? smoothstep(d, fork + .18, fork + .30) : 1);
}
