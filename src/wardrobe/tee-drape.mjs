// How a knitted top of plain cloth lies on whoever wears it. It rests on the shoulder,
// close to the skin, and falls from there: the sleeve straight down past the arm
// that narrows under it, the front from the chest.
import { MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';

const { smoothstep, lerp, clamp } = MathUtils;
const { atan2, cos, floor, hypot, max, min, PI, round, sin } = Math;
const pitch = .006, cols = 40, wrap = c => (c % cols + cols) % cols;
// Below the point where it leaves the arm the cloth narrows by this much per metre.
const narrows = .15;
// The cloth is cut some way off the skin. Where it rests it comes back by this much.
const close = .007;

// How much further than it is cut a long sleeve lies off the forearm.
const free = .001;

const bell = x => Math.exp(-x * x);
// A soft crease: a ridge with a shallow trough below it.
const crease = u => bell(u) - .5 * bell(u - 1.5);

/**
 * Lay the sleeves of a plain top that is cut, in the pose it was modelled in. `inset` is the way to the
 * nearest edge of the cloth and `sleeve(i)` tells whether a vertex is on an arm. Returns
 * `(p, i, way)`, which gives how far vertex `i` at `p` moves away from the middle of its arm, and sets `way` to that direction.
 */
export function sleeveFall(figure, geometry, inset, sleeve, full) {
  const { position, normal } = geometry.attributes, n = new Vector3(), p = new Vector3(), q = new Vector3();
  const arms = ['l', 'r'].map(s => {
    const start = worldPoint(figure.bones['upperarm_' + s]), axis = worldPoint(figure.bones['lowerarm_' + s]).sub(start), length = axis.length();
    axis.normalize();
    // Up and away from the trunk, and the front.
    const out = new Vector3(0, 1, 0).addScaledVector(axis, -axis.y).normalize(), front = new Vector3().crossVectors(axis, out);
    if (front.z < 0) front.negate();
    return { start, axis, length, out, front, from: -.03 };
  });
  const place = (p, { start, axis, out, front }) => {
    q.subVectors(p, start);
    const u = q.dot(out), v = q.dot(front);
    return { t: q.dot(axis), turn: atan2(v, u) / (2 * PI) * cols, r: hypot(u, v) };
  };
  for (const [side, arm] of arms.entries()) {
    const all = [];
    let end = 0;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      if (p.x > 0 !== !side || !sleeve(i)) continue;
      const at = place(p, arm);
      if (at.t < arm.from || at.t > arm.length) continue;
      all.push(at);
      end = max(end, at.t);
    }
    const rows = Math.ceil((end - arm.from) / pitch) + 1;
    let reach = new Float64Array(rows * cols);
    for (const { t, turn, r } of all) {
      const k = round((t - arm.from) / pitch) * cols + wrap(round(turn));
      reach[k] = max(reach[k], r);
    }
    // Fill what no stitch fell into from the nearest around the arm, then from further along it.
    for (const way of [-1, 1]) for (let n = 0; n < rows; n++) {
      const j = way < 0 ? rows - 1 - n : n;
      const row = reach.slice(j * cols, (j + 1) * cols), known = row.some(Boolean);
      for (let c = 0; c < cols; c++) if (!row[c]) {
        let a = 1, b = 1;
        if (known) { while (!row[wrap(c - a)]) a++; while (!row[wrap(c + b)]) b++; }
        reach[j * cols + c] = known && a + b < 9 ? lerp(row[wrap(c - a)], row[wrap(c + b)], a / (a + b)) : reach[clamp(j - way, 0, rows - 1) * cols + c];
      }
    }
    const blur = (field, passes) => {
      for (let pass = 0; pass < passes; pass++) field = field.map((v, k) => {
        const c = k % cols, row = k - c;
        return .4 * v + .15 * (field[row + wrap(c - 1)] + field[row + wrap(c + 1)] + field[max(0, row - cols) + c] + field[min(rows - 1, row / cols + 1) * cols + c]);
      });
      return field;
    };
    reach = blur(reach, 6);
    // Down each column the cloth falls from wherever the arm stands out most.
    const fall = reach.slice(), slope = pitch * narrows;
    for (let k = cols; k < fall.length; k++) fall[k] = max(fall[k], fall[k - cols] - slope);
    Object.assign(arm, { rows, end, reach, fall: blur(fall, 14) });
  }
  const read = (field, { rows, from }, t, turn) => {
    const v = clamp((t - from) / pitch, 0, rows - 1.001), r = floor(v), c = floor(turn), a = v - r, b = turn - c;
    const at = (j, n) => field[j * cols + wrap(n)];
    return (1 - a) * ((1 - b) * at(r, c) + b * at(r, c + 1)) + a * ((1 - b) * at(r + 1, c) + b * at(r + 1, c + 1));
  };
  return (p, i, way) => {
    const arm = arms[p.x > 0 ? 0 : 1], { t, turn, r } = place(p, arm);
    way.copy(q).addScaledVector(arm.axis, -t).divideScalar(r || 1);
    if (t < arm.from) return -close;
    const angle = 2 * PI * turn / cols, elbow = t - arm.length, inner = smoothstep(sin(angle), -.5, .7);
    // The forearm has its own direction. A long sleeve folds in the bend of the elbow and
    // where it stands on the cuff.
    if (full) way.lerp(n.fromBufferAttribute(normal, i), smoothstep(elbow, -.06, .01)).normalize();
    const folds = full ? .0028 * (inner * (crease((elbow + .040 - .018 * cos(angle)) / .016) + .8 * crease((elbow - .012 + .020 * cos(angle)) / .015))
      + smoothstep(elbow, .05, .09) * smoothstep(inset[i], .028, .04) * (crease((inset[i] - .056 - .010 * sin(angle)) / .013) + .7 * crease((inset[i] - .094 + .014 * cos(angle)) / .015))) : 0;
    // The cuff leaves room for the hand to bend.
    if (elbow > 0) return free + .008 * (1 - smoothstep(inset[i], .03, .10)) + folds;
    // A long sleeve goes over to lying evenly on the arm above the elbow.
    const slack = (read(arm.fall, arm, t, turn) - read(arm.reach, arm, t, turn)) * (full ? 1 - smoothstep(t, .55 * arm.length, .95 * arm.length) : 1);
    // It rests on top of the shoulder. On the underside it hangs a little free.
    const down = smoothstep(t, .02, .13), under = .5 - .5 * cos(angle);
    const rest = -close * (1 - down) + (full ? free : .0015 + .002 * under) * down;
    // Creases run from the armpit up and around to the outside, and die out there.
    const hold = down * smoothstep(inset[i], .012, .05) * smoothstep(under, .10, .6);
    const pull = .0034 * (crease((t - .085 - .030 * cos(angle) + .006 * sin(angle)) / .013) + .8 * crease((t - .135 - .036 * cos(angle) - .010 * sin(angle)) / .015));
    return rest + slack + hold * pull + folds;
  };
}

/** How far a plain top comes back to the skin where it rests on the shoulders and the chest: all it is cut off it, less the cloth. */
export const settled = inset => -close * smoothstep(inset, .012, .06);
