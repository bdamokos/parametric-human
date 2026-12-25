// A twin edgewise bracket and a molar tube in millimetres: x along the wire, y
// from the biting edge to the gum and z away from the enamel. The slot is 0.022
// inch (0.56 mm) high and lies at y = 0. Each part is [points, faces, shades].
import { block, round, skin, tube, v } from './parts.mjs';

export const SLOT = 1.3;        // from the enamel to the middle of the wire
const HALF = .28, FLOOR = .98;  // of the slot
const PAD = .22;                // thickness of the base with its cement
const BEVEL = [.2, .09];  // of the wings: along x, and off their outline
const { abs, cos, hypot, max, min, PI, sin } = Math;

// Half the outline of the wings, from the base round the tip to the floor of
// the slot. A tie holds in the hollow under the tip.
const WING = [[1, PAD - .1], [.98, .88], [1.42, .84], [1.62, 1.12], [1.5, 1.52], [1.08, 1.84], [.4, 2.02], [HALF, 1.9], [HALF, FLOOR]];
const DARK = [.4, .25, .22, .8, 1, 1, 1, .8, .06];

/** One bracket. `width` is the way across both twins, `raise` how much thicker its base is. */
export function bracket(width, raise = 0) {
  const lift = ([y, z]) => [y, z > PAD ? z + raise : z], outline = [...WING.map(([y, z]) => lift([-y, z])), ...WING.toReversed().map(lift)].reverse();
  const shades = [...DARK, ...DARK.toReversed()], twin = .345 * width, parts = [];
  for (const start of [-width / 2, width / 2 - twin]) {
    const [points, faces] = block(outline, start, start + twin, BEVEL);
    parts.push([points, faces, points.map((_, i) => shades[i % shades.length])]);
  }
  // The floor of the channel between the twins, rounded so that it catches the light like the wings.
  const x = width / 2 - twin + .05, rows = [-1, -.6, -.2, .2, .6, 1], floor = [], faces = [];
  rows.forEach((y, i) => {
    for (const side of [-1, 0, 1]) floor.push(v(side * x, y, FLOOR + raise + .02 - .3 * y * y - .08 * abs(side)));
    if (i) for (const k of [3 * i - 3, 3 * i - 2]) faces.push([k, k + 1, k + 4], [k, k + 4, k + 3]);
  });
  parts.push([floor, faces, floor.map((_, i) => i % 3 === 1 ? .3 : .1)]);
  return parts;
}

// The outline of a base with round corners.
const outline = (width, height, count) => Array.from({ length: count }, (_, i) => {
  const a = 2 * PI * (i + .5) / count, c = cos(a), s = sin(a), r = (abs(c) ** 5 + abs(s) ** 5) ** -.2;
  return [width / 2 * c * r, height / 2 * s * r];
});

/** The base, laid on the crown by `lay(x, y, z)`, which returns the point z off the enamel. */
export function base(width, height, lay) {
  const count = 16, edge = outline(width, height, count);
  const points = [[1, 0], [1, PAD - .06], [.95, PAD], [.5, PAD]].flatMap(([s, z]) => edge.map(([x, y]) => lay(s * x, s * y, z)));
  points.push(lay(0, 0, PAD));
  const faces = skin(4, count);
  for (let i = 0; i < count; i++) faces.push([3 * count + i, 3 * count + (i + 1) % count, 4 * count]);
  return [points, faces, points.map((_, i) => i < count ? .3 : i < 3 * count ? .75 : i < 4 * count ? .3 : .15)];
}

/** A little cement that was pressed out round the base. `spread(i)` is how far, in mm. */
export function flash(width, height, lay, spread) {
  const count = 24, edge = outline(width, height, count), points = [];
  for (const [far, z] of [[1, .015], [.5, .1], [-.1, .17]]) edge.forEach(([x, y], i) => {
    const s = 1 + far * spread(i) / hypot(x, y);
    points.push(lay(s * x, s * y, z));
  });
  return [points, skin(3, count), points.map((_, i) => i < count ? .92 : i < 2 * count ? .75 : .45)];
}

// The way of a tie: behind the tips of the wings, and over the wire on both sides of the bracket.
function tiePath(width, raise, thick, wire, count = 24) {
  const over = SLOT + raise + wire + .8 * thick, under = .82 + .6 * raise, wide = width / 2 + .55 * thick, tall = 1.41 + .85 * thick;
  return Array.from({ length: count }, (_, i) => {
    const a = 2 * PI * i / count, c = cos(a), s = sin(a), r = (abs(c) ** 3.2 + abs(s) ** 3.2) ** (-1 / 3.2);
    const t = min(1, max(0, (abs(tall * s * r) - .5) / .9)), low = t * t * (3 - 2 * t);
    return v(wide * c * r, tall * s * r, over + (under - over) * low);
  });
}

/** An elastic ring as it lies on a bracket. `wire` is half the thickness of the wire. */
export function elastic(width, raise, wire) {
  const thick = .18, sides = 8, path = tiePath(width, raise, thick, wire), [points, faces] = tube(path, round(thick, sides), [v(0, 0, 1)], { closed: true });
  // Darker where it dives under the wings.
  const shade = (p, { z }) => (p.z < z - .1 ? .6 : 1) * (.7 + .3 * min(1, max(0, (z - raise - .7) / .6)));
  return [[points, faces, points.map((p, i) => shade(p, path[Math.floor(i / sides)]))]];
}

/** A steel tie: a thin wire round the wings, its two ends twisted and tucked in under the archwire, against the tooth. */
export function steelTie(width, raise, wire) {
  const parts = [tube(tiePath(width, raise, .125, wire), round(.125, 5), [v(0, 0, 1)], { closed: true })];
  for (const turn of [0, PI]) {
    const path = Array.from({ length: 15 }, (_, i) => {
      const t = i / 14, a = turn + 5 * PI * t;
      return v(width / 2 + .1 + .95 * t ** .8 + .03 * cos(a), .85 - .8 * t ** 1.6 + .09 * cos(a), 1.05 + raise - .75 * t + .09 * sin(a));
    });
    parts.push(tube(path, round(.09, 5), [v(0, 0, 1)]));
  }
  return parts;
}

/** A small hook with a ball at its end, for elastics. It leaves the bracket at (x, from, z). */
export function hook(x, z, from = 1.2) {
  const path = [[0, 0, -.15], [.03, .4, -.1], [.07, .7, -.16], [.1, .92, -.24], [.12, 1.05, -.29], [.13, 1.2, -.35], [.14, 1.3, -.39]].map(([a, b, c]) => v(x + Math.sign(x) * a, from + b, z + c));
  return tube(path, round(1, 7), [v(0, 0, 1)], { scale: [.27, .22, .2, .22, .3, .27, .12] });
}

/** The tube of a first molar, which takes the wire from end to end. */
export function molarTube(length, raise) {
  const top = SLOT + raise + .78, outer = [[-1.15, .1], [1.15, .1], [1.12, .75], [.85, top - .3], [.5, top], [-.5, top], [-.85, top - .3], [-1.12, .75]];
  const [points, faces] = block(outer, -length / 2, length / 2, [.25, .16]);
  return [points, faces, points.map((_, i) => [.4, .4, .8, 1, 1, 1, 1, .8][i % 8])];
}

/**
 * What the enamel under a bracket loses of the light: a sheet on the crown
 * whose shades are the share of the light that is left.
 * `half` is half the width of the crown, `low` the way down (1 or -1) and `deep` the strength.
 */
export function contact(width, height, half, low, deep, lay) {
  const across = 13, up = 13, points = [], faces = [], shade = [], bell = (d, wide) => Math.exp(-((d / wide) ** 2));
  for (let j = 0; j < up; j++) for (let i = 0; i < across; i++) {
    const x = half * .94 * (2 * i / (across - 1) - 1), y = 2.9 * (2 * j / (up - 1) - 1);
    const off = hypot(max(0, abs(x) - width / 2), max(0, abs(y - .3 * low) - height / 2 + .1)), edge = min(1, (1 - abs(x) / half) * 5) * min(1, (2.9 - abs(y)) * 2);
    points.push(lay(x, y, .04));
    shade.push(1 - deep * max(0, edge) * max(.72 * bell(off, .5), .42 * bell(y - .4 * low, .42)));
    if (i && j) {
      const d = j * across + i, c = d - 1, b = d - across, a = b - 1;
      faces.push([a, b, d], [a, d, c]);
    }
  }
  return [points, faces, shade];
}
