// The underside of somebody who sits. The weight presses the buttocks up and out,
// and the thighs next to them fill down, so that both rest on one plane. It is worked out
// in the seated pose and taken back into the pattern, so that the skin and the
// clothes over it, each with its own share of the joints, come out alike.
import { MathUtils } from 'three';
import { legsOf } from '../shared/seated.mjs';

const { abs, ceil, floor, max, min, sign } = Math, { clamp, lerp, smoothstep } = MathUtils;
const STEP = .008, WIDE = 60, LONG = 60, BACK = -.22;
export const RAMP = [20, 94];
const sitters = new WeakMap();
/** What presses the seat of a figure, or undefined for one without buttocks of its own. */
export const sitterOf = figure => sitters.get(figure.root);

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
  const { frames, joints, rest } = legsOf(figure), palette = joints(frames(90, 90)), hip = rest.thigh_l.toArray(), s = new Float64Array(12);
  const blend = ({ skinIndex, skinWeight }, i) => {
    s.fill(0);
    for (let k = 0; k < 4; k++) {
      const by = skinWeight.getComponent(i, k), at = 12 * skinIndex.getComponent(i, k);
      if (by) for (let c = 0; c < 12; c++) s[c] += by * palette[at + c];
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
  const own = undersideOf(seated(mesh.geometry.attributes, points), wholeIndex(mesh.geometry), hip, size), plane = min(...own) + .027;
  const sitter = {
    palette, own,
    under: (geometry, from) => undersideOf(seated(geometry.attributes, from), wholeIndex(geometry), hip, size),
    /** How far each point goes in the pattern. `under` is its surface from below, `ease` how far it lies outside the skin. */
    press(attributes, from, under = own, ease = 0) {
      const at = seated(attributes, from), out = new Float32Array(from.length), floorAt = plane - ease;
      for (let i = 0; i < from.length; i += 3) {
        const x = at[i] / size, y = (at[i + 1] - hip[1]) / size, w = (at[i + 2] - hip[2]) / size;
        if (y >= 0) continue;
        const a = clamp(x / STEP + WIDE / 2, 0, WIDE - 1.001), b = clamp((w - BACK) / STEP, 0, LONG - 1.001), p = floor(a), q = floor(b), cell = q * WIDE + p;
        const low = lerp(lerp(under[cell], under[cell + 1], a - p), lerp(under[cell + WIDE], under[cell + WIDE + 1], a - p), b - q), over = low - floorAt;
        // Between the thighs cloth spans the gap. Behind and at the sides the seat stays round, and forward the thighs have more to fill.
        const inner = smoothstep(w, -.09, .02) * (1 - smoothstep(abs(x), .10, .17)), reach = lerp(.034, (ease ? .07 : .055) + .035 * smoothstep(w, .03, .1), inner), flat = over < 0 ? .1 * over : over * smoothstep(over, ease ? .015 * inner : 0, reach), by = (flat - over) * (1 - smoothstep(w, .14, .25)), share = clamp(y / min(low, -.03), 0, 1) ** 1.5;
        if (abs(by * share) < 1e-5) continue;
        const dy = size * by * share, dx = sign(x) * .4 * max(0, dy) * smoothstep(abs(x), .02, .1);
        // Back through the blend of the joints: columns a, b and c, by Cramer's rule.
        const [ax, ay, az, bx, bby, bz, cx, cy, cz] = blend(attributes, i / 3), det = ax * (bby * cz - bz * cy) - bx * (ay * cz - az * cy) + cx * (ay * bz - az * bby);
        if (abs(det) < .05) continue;
        out[i] = (dx * (bby * cz - bz * cy) - dy * (bx * cz - bz * cx)) / det;
        out[i + 1] = (dy * (ax * cz - az * cx) - dx * (ay * cz - az * cy)) / det;
        out[i + 2] = (dx * (ay * bz - az * bby) - dy * (ax * bz - az * bx)) / det;
      }
      return out;
    },
  };
  sitters.set(figure.root, sitter);
  return sitter;
}
