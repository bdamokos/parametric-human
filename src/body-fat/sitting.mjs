// The underside of somebody who sits. The weight presses the buttocks up and out,
// and the thighs next to them fill down, so that both rest on one plane. It is worked out
// in the seated pose and taken back into the pattern, so that the skin and the
// clothes over it, each with its own share of the joints, come out alike.
import { MathUtils } from 'three';
import { legsOf } from '../shared/seated.mjs';

const { abs, ceil, floor, max, min, sign } = Math, { clamp, lerp, smoothstep } = MathUtils;
const STEP = .008, WIDE = 60, LONG = 60, BACK = -.22;
const SLICE = .016, SLICES = 28, LAYER = .01, LAYERS = 10;
export const RAMP = [20, 94];
const sitters = new WeakMap();
/** What presses the seat of a figure, or undefined for one without buttocks of its own. */
export const sitterOf = figure => sitters.get(figure.root);

// A grid between its places, `a` along a row of `wide` and `b` across the rows.
function read(grid, a, b, wide) {
  const i = clamp(a, 0, wide - 1.001), j = clamp(b, 0, grid.length / wide - 1.001), p = floor(i), q = floor(j), at = q * wide + p;
  return lerp(lerp(grid[at], grid[at + 1], i - p), lerp(grid[at + wide], grid[at + wide + 1], i - p), j - q);
}

// The lowest place of a surface over each cell of the floor, smoothed.
function undersideOf(points, index, hip, size) {
  const low = new Float64Array(WIDE * LONG).fill(NaN), u = i => points[3 * i] / size / STEP + WIDE / 2, w = i => ((points[3 * i + 2] - hip[2]) / size - BACK) / STEP;
  for (let f = 0; f < index.length; f += 3) {
    const [a, b, c] = [index[f], index[f + 1], index[f + 2]], [ua, ub, uc, wa, wb, wc] = [u(a), u(b), u(c), w(a), w(b), w(c)], det = (ub - ua) * (wc - wa) - (uc - ua) * (wb - wa);
    if (abs(det) < 1e-9 || min(points[3 * a + 1], points[3 * b + 1], points[3 * c + 1]) > hip[1] + .02) continue;
    for (let j = max(0, ceil(min(wa, wb, wc))); j <= min(LONG - 1, max(wa, wb, wc)); j++) for (let i = max(0, ceil(min(ua, ub, uc))); i <= min(WIDE - 1, max(ua, ub, uc)); i++) {
      const s = ((i - ua) * (wc - wa) - (uc - ua) * (j - wa)) / det, t = ((ub - ua) * (j - wa) - (i - ua) * (wb - wa)) / det;
      if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
      const y = (points[3 * a + 1] + s * (points[3 * b + 1] - points[3 * a + 1]) + t * (points[3 * c + 1] - points[3 * a + 1]) - hip[1]) / size, at = j * WIDE + i;
      if (!(low[at] <= y)) low[at] = y;
    }
  }
  // Beside the body the floor of the grid rises to the joints, where nothing moves.
  let out = low.map(y => Number.isNaN(y) ? 0 : min(y, 0));
  for (let pass = 0; pass < 2; pass++) out = out.map((y, at) => {
    const i = at % WIDE, near = [i ? at - 1 : at, i < WIDE - 1 ? at + 1 : at, at - WIDE, at + WIDE].map(k => out[k] ?? y);
    return .4 * y + .15 * (near[0] + near[1] + near[2] + near[3]);
  });
  return out;
}

/** Make the sitter of a figure from its finest skin at `points` in the bind pose. */
export function makeSitter(figure, mesh, points, size) {
  // The thighs lie straight ahead, as a pose raises them, so neither is turned about its own length.
  const { frames, joints, rest } = legsOf(figure, 0), palette = joints(frames(90, 90)), hip = rest.thigh_l.toArray(), s = new Float64Array(12);
  const thighs = new Set(figure.skeleton.bones.flatMap(({ name }, i) => /^thigh/.test(name) ? [12 * i] : []));
  let thigh = 0;
  const blend = ({ skinIndex, skinWeight }, i) => {
    s.fill(0);
    thigh = 0;
    for (let k = 0; k < 4; k++) {
      const by = skinWeight.getComponent(i, k), at = 12 * skinIndex.getComponent(i, k);
      if (by) for (let c = 0; c < 12; c++) s[c] += by * palette[at + c];
      if (thighs.has(at)) thigh += by;
    }
    return s;
  };
  const seated = (attributes, from) => {
    const out = new Float64Array(from.length);
    for (let i = 0; i < from.length; i += 3) {
      const m = blend(attributes, i / 3), x = from[i], y = from[i + 1], z = from[i + 2];
      for (let k = 0; k < 3; k++) out[i + k] = m[k] * x + m[3 + k] * y + m[6 + k] * z + m[9 + k];
    }
    return out;
  };
  const wholeIndex = g => (g.userData.fullIndex ?? g.index).array;
  const own = undersideOf(seated(mesh.geometry.attributes, points), wholeIndex(mesh.geometry), hip, size), plane = min(...own) + .027, sides = new Float64Array(SLICES * LAYERS).fill(1);
  // How far a point of the underside goes up, or down to the plane.
  const lift = (under, x, y, w, ease) => {
    const low = read(under, clamp(x / STEP + WIDE / 2, 0, WIDE - 1.001), (w - BACK) / STEP, WIDE), over = low - plane + ease;
    // Between the thighs cloth spans the gap. Behind and at the sides the seat stays round, and forward the thighs have more to fill, as far as the edge of a seat.
    const inner = smoothstep(w, -.09, .02) * (1 - smoothstep(abs(x), .10, .17)), thigh = smoothstep(w, .03, .1), reach = lerp(lerp(.034, .075, thigh), lerp(.12, .15, thigh), inner), flat = over < 0 ? .1 * over : over * smoothstep(over, ease ? .015 * inner : 0, reach);
    const by = (flat - over) * (1 - smoothstep(w, .24, .34)) * clamp(y / min(low, -.03), 0, 1) ** 1.5;
    // The underside is smoothed, so a point below it must not be filled through the plane.
    return by < 0 ? max(by, min(0, plane - ease - y)) : by;
  };
  // What is pressed goes out to the sides: a seat is widest just above the plane and meets it nearly
  // upright. `sides` says how much wider each layer over the plane becomes, slice by slice from the back.
  {
    const at = seated(mesh.geometry.attributes, points), index = wholeIndex(mesh.geometry), wide = new Float64Array(SLICES * LAYERS), p = [0, 0, 0];
    for (let e = 0; e < index.length; e++) {
      const a = 3 * index[e], b = 3 * index[e % 3 === 2 ? e - 2 : e + 1];
      if (at[a + 1] > hip[1] || at[b + 1] > hip[1]) continue;
      for (let t = 0; t < 1; t += .25) {
        for (let k = 0; k < 3; k++) p[k] = (lerp(at[a + k], at[b + k], t) - (k ? hip[k] : 0)) / size;
        const dy = lift(own, ...p, 0), x = abs(p[0]) + .4 * max(0, dy) * smoothstep(abs(p[0]), .02, .1), j = Math.round((p[2] - BACK) / SLICE), k = Math.round((p[1] + dy - plane) / LAYER);
        if (x > .3 || j < 0 || j >= SLICES || k < -1 || k >= LAYERS) continue;
        const cell = max(0, k) * SLICES + j;
        wide[cell] = max(wide[cell], x);
      }
    }
    for (let j = 0; j < SLICES; j++) {
      const most = max(...Array.from({ length: LAYERS }, (_, k) => wide[k * SLICES + j])), here = 1 - smoothstep(j * SLICE + BACK, .06, .18);
      for (let k = 0; k < LAYERS; k++) {
        const now = wide[k * SLICES + j], round = .004 + .020 * max(0, 1 - k * LAYER / .032) ** 2;
        if (now > .06) sides[k * SLICES + j] = 1 + here * (1 - smoothstep(k * LAYER, .05, .09)) * max(0, min((most - round) / now, 1.35) - 1);
      }
    }
    for (let pass = 0; pass < 2; pass++) sides.set(sides.map((s, at) => {
      const j = at % SLICES, near = [j ? at - 1 : at, j < SLICES - 1 ? at + 1 : at, at - SLICES, at + SLICES].map(k => sides[k] ?? s);
      return .5 * s + .125 * (near[0] + near[1] + near[2] + near[3]);
    }));
  }
  const sitter = {
    palette, own,
    under: (geometry, from) => undersideOf(seated(geometry.attributes, from), wholeIndex(geometry), hip, size),
    /** How far each point goes in the pattern. `under` is its surface from below, `ease` how far it lies outside the skin. */
    press(attributes, from, under = own, ease = 0) {
      const at = seated(attributes, from), out = new Float32Array(from.length), floorAt = plane - ease;
      for (let i = 0; i < from.length; i += 3) {
        const x = at[i] / size, y = (at[i + 1] - hip[1]) / size, w = (at[i + 2] - hip[2]) / size;
        blend(attributes, i / 3);
        // A full thigh sinks on top too, where a lean one is no higher than this.
        const high = max(0, y - ease - .085), sunk = high && -.55 * high * high / (high + .015) * smoothstep(thigh, .35, .8) * smoothstep(w, .02, .10);
        if (y >= 0 && !sunk) continue;
        const dy = y >= 0 ? sunk : lift(under, x, y, w, ease), aside = sign(x) * .4 * max(0, dy) * smoothstep(abs(x), .02, .1);
        const wider = y >= 0 ? 0 : read(sides, (w - BACK) / SLICE, (y + dy - floorAt) / LAYER, SLICES) - 1;
        const across = size * (aside + (x + aside) * wider * smoothstep(abs(x), .03, .12)), up = size * dy;
        if (abs(across) + abs(up) < 1e-5) continue;
        // Back through the blend of the joints: columns a, b and c, by Cramer's rule.
        const [ax, ay, az, bx, bby, bz, cx, cy, cz] = s, det = ax * (bby * cz - bz * cy) - bx * (ay * cz - az * cy) + cx * (ay * bz - az * bby);
        if (abs(det) < .05) continue;
        out[i] = (across * (bby * cz - bz * cy) - up * (bx * cz - bz * cx)) / det;
        out[i + 1] = (up * (ax * cz - az * cx) - across * (ay * cz - az * cy)) / det;
        out[i + 2] = (across * (ay * bz - az * bby) - up * (ax * bz - az * bx)) / det;
      }
      return out;
    },
  };
  sitters.set(figure.root, sitter);
  return sitter;
}
