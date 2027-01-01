// Clothes over a pregnant belly. Every pattern keeps its own cut. This module says
// how a garment is worn, and how far out its cloth has to lie to clear the belly.
import { MathUtils } from 'three';
import { fittedPositions } from '../garment.mjs';
import { contract } from '../contract.mjs';
import { worldPoint } from '../math.mjs';
import { armTest, selected, waist } from './patterns.mjs';

const { clamp, lerp, smoothstep } = MathUtils, { PI, abs, atan2, cos, exp, floor, ceil, hypot, log1p, max, min, sin } = Math;

const modes = {
  bottom: ['auto', 'over_bump', 'under_bump', 'none'],
  top: ['auto', 'ruched', 'empire', 'relaxed', 'none'],
  outerwear: ['auto', 'open', 'relaxed', 'none'],
};
const trousers = ['basic_shorts', 'trousers', 'jeans', 'pleated_trousers', 'chinos', 'wide_leg_trousers', 'joggers', 'cargo_pants',
  'scrub_trousers', 'bermuda_shorts', 'track_shorts', 'seated_trousers', 'shalwar', 'pencil_skirt', 'pleated_skirt', 'a_line_skirt', 'maxi_skirt'];

/**
 * How a garment is worn. `usual` is what a top does over a belly by itself, and
 * `opens` marks one that has a front to leave open, like a coat.
 */
export function maternity(figure, slot, value = 'auto', { usual = 'ruched', opens = false } = {}) {
  const ways = opens ? modes.outerwear : modes[slot];
  if (!ways.includes(value)) throw new RangeError(`Expected maternity ${ways.map(v => `'${v}'`).join(', ')}`);
  const weeks = figure.pregnancy ?? 0;
  if (!(weeks > 0)) return 'none';
  if (value !== 'auto') return value;
  if (slot === 'bottom') return weeks < 22 ? 'under_bump' : 'over_bump';
  return slot === 'top' && !opens ? usual : weeks < 24 ? 'relaxed' : 'open';
}

const step = .01, turns = 96, forms = new WeakMap();
/** Marks in `raw` how far out a surface reaches at each angle and height. */
export function trace(raw, { rows, low, z, step, turns }, points, index, skip) {
  const at = i => [atan2(points[3 * i], points[3 * i + 2] - z) * turns / (2 * PI), (points[3 * i + 1] - low) / step, hypot(points[3 * i], points[3 * i + 2] - z)];
  for (let k = 0; k < index.length; k += 3) {
    const ids = [index[k], index[k + 1], index[k + 2]];
    if (ids.some(skip)) continue;
    const [a, b, c] = ids.map(at);
    for (const v of [b, c]) v[0] -= turns * Math.round((v[0] - a[0]) / turns);
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (abs(area) < 1e-9) continue;
    for (let j = max(0, ceil(min(a[1], b[1], c[1]))); j <= min(rows - 1, max(a[1], b[1], c[1])); j++) {
      for (let i = ceil(min(a[0], b[0], c[0])); i <= max(a[0], b[0], c[0]); i++) {
        const u = ((i - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (j - a[1])) / area, v = ((b[0] - a[0]) * (j - a[1]) - (i - a[0]) * (b[1] - a[1])) / area;
        if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
        const cell = j * turns + (i % turns + turns) % turns;
        raw[cell] = max(raw[cell], a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]));
      }
    }
  }
}

// Only what lies wholly between the hips and the chest counts for the belly.
function mark(shape, points, index, skip) {
  trace(shape.raw, shape, points, index, i => points[3 * i + 1] < shape.low - .03 || points[3 * i + 1] > shape.top + .03 || skip(i));
}

// The belly as a distance from an upright axis, by angle and height, without arms.
function form(figure) {
  if (!(figure.pregnancy > 0)) return null;
  if (forms.has(figure)) return forms.get(figure);
  const body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin), points = fittedPositions(body);
  const arm = armTest(figure, body), index = (body.geometry.userData.fullIndex ?? body.geometry.index).array;
  const hip = worldPoint(figure.bones.thigh_l), chest = worldPoint(figure.bones.spine_03), low = hip.y - .03, top = chest.y + .08, neck = worldPoint(figure.bones.neck_01).y;
  const rows = ceil((top - low) / step) + 1, raw = new Float64Array(rows * turns);
  const made = { step, turns, raw, rows, low, top, z: hip.z, hip: hip.y, bust: neck - .44 * (neck - worldPoint(figure.bones.pelvis).y), belt: waist(figure), cuts: new Map() };
  forms.set(figure, made);
  mark(made, points, index, arm);
  return made;
}

// The skin with its hollows bridged. Only what stands out holds it up.
function domed(raw, rows) {
  const at = (cells, i, j) => cells[clamp(j, 0, rows - 1) * turns + (i + turns) % turns];
  let cells = Float64Array.from(raw);
  for (let pass = 0; pass < 60; pass++) {
    const old = cells, free = pass > 54;
    cells = old.map((_, k) => {
      const i = k % turns, j = floor(k / turns), mean = .3 * (at(old, i - 1, j) + at(old, i + 1, j)) + .2 * (at(old, i, j - 1) + at(old, i, j + 1));
      return free ? mean : max(raw[k], mean);
    });
  }
  return cells;
}

/**
 * The support a layer of cloth finds on the belly, or null without a pregnancy.
 * `ease` is its distance from the skin. Below the apex it comes back in by `fall`
 * metres per metre: little for a skirt, a lot for trousers. With `over` the cloth
 * lies on these meshes instead of the skin, and `around` is the share of it that
 * the back gets as well. `fitted` cloth was cut to the hips already, so that only
 * the front makes room.
 */
export function bump(figure, { ease, fall, over, around = 0, fitted = false }) {
  const belly = form(figure);
  if (!belly) return null;
  const shape = over ? { ...belly, raw: new Float64Array(belly.raw.length), cuts: new Map() } : belly;
  for (const mesh of over ?? []) mark(shape, fittedPositions(mesh), mesh.geometry.index.array, () => false);
  const { raw, rows, low, top, bust, z: middle } = shape;
  if (!shape.cuts.has(fall)) {
    // Up to the next stitch the cloth is straight. Cover the neighbours as well.
    const wide = raw.map((_, k) => {
      const j = floor(k / turns), i = k % turns;
      let most = 0;
      for (let y = max(0, j - 1); y <= min(rows - 1, j + 1); y++) for (let x = i - 1; x <= i + 1; x++) most = max(most, raw[y * turns + (x + turns) % turns]);
      return most;
    });
    for (let j = rows - 2; j >= 0; j--) for (let i = 0; i < turns; i++) wide[j * turns + i] = max(wide[j * turns + i], wide[(j + 1) * turns + i] - fall * step);
    shape.cuts.set(fall, wide);
  }
  const cells = shape.cuts.get(fall);
  const radius = (cells, a, y) => {
    const u = a * turns / (2 * PI) + turns, v = clamp((y - low) / step, 0, rows - 1), i = floor(u), j = min(rows - 2, floor(v));
    const cell = (i, j) => cells[j * turns + i % turns];
    return lerp(lerp(cell(i, j), cell(i + 1, j), u - i), lerp(cell(i, j + 1), cell(i + 1, j + 1), u - i), v - j);
  };
  const support = (a, y) => radius(cells, a, y) - fall * max(0, low - y);
  return {
    // Move a stitch out to the support. `lift` is its height above its own layer.
    clear(p, lift = 0, share = 1) {
      const dz = p.z - middle, r = hypot(p.x, dz), a = atan2(p.x, dz);
      const ahead = max(around, smoothstep(cos(a), -.35, .15));
      if (!ahead || r < 1e-6 || p.y >= top) return p;
      const front = fitted ? smoothstep(cos(a), .1, .6) : 1, hold = lerp(radius(raw, a, p.y) - fall * max(0, low - p.y), support(a, p.y), front) - .010 * (1 - front) ** 5, out = ease => {
        const over = (r - lift - hold - ease * share * front) / .004;
        return .004 * (over > 30 ? 0 : over < -30 ? -over : log1p(exp(-abs(over))) + max(0, -over));
      };
      // Over the ribs the room runs out into the cut of the garment itself, but
      // the cloth still stays off the skin.
      const by = ahead * max((1 - smoothstep(p.y, top - .13, top)) * out(ease), (1 - smoothstep(p.y, top - .04, top)) * out(min(ease, .005)));
      p.x *= 1 + by / r;
      p.z = middle + dz * (1 + by / r);
      return p;
    },
    // Draw a close hem in to the layer below, or to the skin above that.
    draw(p, share) {
      const dz = p.z - middle, r = hypot(p.x, dz), a = atan2(p.x, dz), to = max(radius(belly.raw, a, p.y) + .008, radius(raw, a, p.y) + .003);
      if (!(share > 0 && r > to)) return p;
      const by = lerp(r, to, share) / r;
      p.x *= by;
      p.z = middle + dz * by;
      return p;
    },
    // Lay soft jersey over it as one smooth dome, across the navel and the folds
    // of the skin, up to right below the bust. `out` is how far its layer stands
    // off beside the usual ease.
    span(p, out = 0, share = 1) {
      const dz = p.z - middle, r = hypot(p.x, dz), a = atan2(p.x, dz);
      const by = share * smoothstep(cos(a), -.2, .4) * (1 - smoothstep(p.y, bust - .08, bust - .015)) * clings(figure);
      if (!by || r < 1e-6) return p;
      shape.dome ??= domed(raw, rows);
      const to = lerp(r, max(radius(raw, a, p.y) + .004, radius(shape.dome, a, p.y) + ease + out), by) / r;
      p.x *= to;
      p.z = middle + dz * to;
      return p;
    },
    // Lay the sewn edge on the skin at its height.
    lay(p) {
      const dz = p.z - middle, r = hypot(p.x, dz), a = atan2(p.x, dz), to = radius(raw, a, p.y) + .001;
      if (to > .02) { p.x *= to / r; p.z = middle + dz * to / r; }
      return p;
    },
    angle: p => atan2(p.x, p.z - middle),
    // The depth of the axis, and how far out the skin lies.
    middle,
    skin: (a, y) => radius(raw, a, y),
  };
}

/** How far a waistband dips in front, below the bump, by angle. Null where none does. */
export function dip(figure, mode) {
  const shape = mode === 'under_bump' && form(figure);
  if (!shape) return null;
  const deep = .5 * (shape.belt - shape.hip);
  return p => deep * smoothstep(cos(atan2(p.x, p.z - shape.z)), -.1, .85);
}
/** The same line for whatever is sewn to the waistband of the trousers or skirt. */
export function dipBelow(figure, recipe) {
  if (!(figure.pregnancy > 0)) return null;
  for (const id of trousers) {
    const part = selected(recipe, id);
    if (part) return dip(figure, maternity(figure, 'bottom', part.options?.maternity ?? part.maternity));
  }
  return null;
}
/** Depth below the belt where a knitted panel over the bump is sewn to the cloth. */
export function panelSeam(figure, mode, band) {
  const shape = mode === 'over_bump' && form(figure);
  return shape && (a => lerp(band, .82 * (shape.belt - shape.hip), smoothstep(cos(a), -.05, .75)));
}
/** The same for cloth that is cut from the body: how far below that seam a point lies. */
export function panelCut(figure, mode, band) {
  const seam = panelSeam(figure, mode, band), shape = seam && form(figure);
  return seam ? p => shape.belt - p.y - seam(atan2(p.x, p.z - shape.z)) : undefined;
}
/** The share of the front in what goes round the body, by a point of it. */
export const ahead = (figure, p) => max(0, cos(atan2(p.x, p.z - form(figure).z))) ** 2;
/**
 * From the first weeks to the middle of a pregnancy the waist of a dress moves up, from `rise` to right
 * below the bust. A full chest reaches further down and needs room to fall to the seam without a ledge.
 */
export const empire = (figure, rise = 0) => {
  const share = smoothstep(figure.pregnancy ?? 0, 8, 24), { l = 0, r = 0 } = share ? figure.chest?.volume ?? {} : {};
  const hangs = max(l, r) > .4 ? max(0, waist(figure) + .24 - figure.chest.middle('l').y) : 0, under = .19 - .05 * smoothstep(max(l, r), .4, 1.1) - hangs;
  return { rise: lerp(rise, max(rise, under), share), share };
};
/** How fast the bodice of such a dress comes back in to its seam: from a full chest it must in a short way. */
export const gathered = ({ chest }) => max(.15, 1.3 * smoothstep(max(chest?.volume?.l ?? 0, chest?.volume?.r ?? 0), .3, .8));
/** How much soft jersey clings to the shape above a belly, from 0 to 1. */
export const clings = figure => smoothstep(figure.pregnancy ?? 0, 6, 18);
/** Extra length of a front hem over the bump. */
export const hemDrop = figure => figure.pregnancy > 0 ? .035 * smoothstep(figure.pregnancy, 10, 36) : 0;
/** Small gathers in the side seams beside the belly. */
export const ruche = (a, y) => .0036 * sin(y * 2 * PI / .034 + 1.2 * sin(3 * a)) * exp(-(((abs(a) - 1.3) / .34) ** 2));
