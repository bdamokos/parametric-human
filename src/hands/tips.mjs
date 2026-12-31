// The ends of the fingers as round surfaces. The base draws a fingertip with a
// few flat faces up to nine millimetres long, and a finer mesh between them only
// divides those. Here the smooth surface nearest to the skin of the last link is
// found, and every point of a finer mesh comes to it.
import { Vector3 } from 'three';

const { max, min, ceil, hypot, cos, sin } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// In the units of a nail bed, close to a millimetre: how long the skin takes
// from the last joint to turn into the round surface.
const BLEND = 7;
// The surface is a distance from an axis that ends in the middle of a sphere:
// waves round the axis times powers along it. The shorter a wave, the more it costs.
const WAVES = 3, POWERS = 3, COST = 3e-4;

// Points spread over the skin of one digit past its last joint, as
// [across, along, up, the area they stand for] in the frame of its nail bed.
function spread({ points, digit, triangles }, d, { joint, x, y, z }) {
  const out = [], p = [new Vector3(), new Vector3(), new Vector3()], q = new Vector3(), u = new Vector3(), v = new Vector3();
  for (let f = 0; f < triangles.length; f += 3) {
    const own = [0, 1, 2].map(k => triangles[f + k]);
    if (own.some(i => digit[5 * i + d] < .5)) continue;
    own.forEach((i, k) => p[k].fromArray(points, 3 * i).sub(joint.p));
    if (p.every(v => v.dot(y) < 0)) continue;
    const steps = min(8, ceil(max(p[0].distanceTo(p[1]), p[1].distanceTo(p[2]), p[2].distanceTo(p[0])) / 1.5));
    const area = u.subVectors(p[1], p[0]).cross(v.subVectors(p[2], p[0])).length() / steps ** 2;
    // The middles of steps × steps small triangles.
    for (let i = 0; i < steps; i++) for (let j = 0; j < 2 * (steps - i) - 1; j++) {
      const third = j % 2 ? 2 / 3 : 1 / 3, a = (i + third) / steps, b = ((j >> 1) + third) / steps;
      q.copy(p[0]).multiplyScalar(1 - a - b).addScaledVector(p[1], a).addScaledVector(p[2], b);
      if (q.dot(y) > -3) out.push([q.dot(x), q.dot(y), q.dot(z), area]);
    }
  }
  return out;
}

/**
 * The round end of digit `d`, whose nail lies on `bed`: the way of a point
 * [across, along, up] onto it. The digit keeps its length.
 */
export function roundTip(surface, d, bed) {
  const skin = spread(surface, d, bed), tip = skin.reduce((most, p) => max(most, p[1]), 0);
  // The axis runs through the middle of the slices, up to half a width before the end.
  const middle = (from, to, k) => {
    const [a, b] = skin.reduce(([a, b], p) => p[1] > from && p[1] < to ? [min(a, p[k]), max(b, p[k])] : [a, b], [Infinity, -Infinity]);
    return { at: .5 * (a + b), half: .5 * (b - a) };
  };
  const radius = middle(0, tip, 0).half, top = tip - radius, end = tip - .5 * radius;
  const axis = k => {
    const a = middle(0, .5 * top, k).at, b = middle(.5 * top, end, k).at;
    return y => a + (b - a) * (y - .25 * top) / (.5 * end);
  };
  const across = axis(0), up = axis(2);
  // The middle that a point belongs to runs along the axis and slows down into that of the sphere.
  const ease = .4 * radius;
  const polar = ([x, y, z]) => {
    const c = y - ease * Math.log1p(Math.exp((y - top) / ease)), a = x - across(c), b = z - up(c), off = hypot(a, b) || 1e-9, r = hypot(off, y - c);
    return { a, b, c, r, cs: a / off, sn: b / off, along: (y - c) / r + (c - top) / radius, off: off / r };
  };
  const f = new Float64Array((2 * WAVES + 1) * (POWERS + 1)), size = f.length, costs = [];
  const terms = ({ along, off, cs, sn }) => {
    let k = 0, c = 1, s = 0;
    for (let m = 0; m <= WAVES; m++) {
      for (let n = 0, g = 1; n <= POWERS; n++, g *= along) {
        f[k++] = g * c;
        if (m) f[k++] = g * s;
      }
      [c, s] = [off * (c * cs - s * sn), off * (s * cs + c * sn)];
    }
    return f;
  };
  for (let m = 0; m <= WAVES; m++) for (let n = 0; n <= POWERS; n++) for (let k = 0; k < (m ? 2 : 1); k++) costs.push(COST * (m * m + n * n) ** 2 + 1e-7);
  // The least squares over all of the skin.
  const A = Array.from({ length: size }, () => new Float64Array(size + 1));
  let whole = 0;
  for (const p of skin) {
    const at = polar(p);
    terms(at);
    whole += p[3];
    for (let i = 0; i < size; i++) {
      const row = A[i], w = p[3] * f[i];
      for (let j = i; j < size; j++) row[j] += w * f[j];
      row[size] += w * at.r;
    }
  }
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < i; j++) A[i][j] = A[j][i];
    A[i][i] += costs[i] * whole;
  }
  for (let i = 0; i < size; i++) for (let r = 0; r < size; r++) if (r !== i) {
    const k = A[r][i] / A[i][i];
    for (let j = i; j <= size; j++) A[r][j] -= k * A[i][j];
  }
  const weights = A.map((row, i) => row[size] / row[i]), reach = at => {
    let sum = 0;
    terms(at);
    for (let i = 0; i < size; i++) sum += f[i] * weights[i];
    return sum;
  };
  let far = 0;
  for (let along = 1; along > .8; along -= .03) for (let turn = 0; turn < 2 * Math.PI; turn += .5) far = max(far, along * reach({ along, cs: cos(turn), sn: sin(turn), off: (1 - along * along) ** .5 }));
  const longer = (tip - top - far) / far ** 2;
  return v => {
    const start = smooth(0, BLEND, v[1]);
    if (!start) return v;
    const y = v[1] - longer * max(0, v[1] - top) ** 2, { a, b, c, r, ...at } = polar([v[0], y, v[2]]), s = reach(at) / r;
    // The back between the joint and the nail keeps its own shape. The round
    // surface runs lower there, and the nail would lie in a trench.
    const share = start * (1 - smooth(.1, .7, at.sn) * (1 - smooth(bed.base - 2, bed.base + 3, v[1])));
    const to = [across(c) + a * s, c + (y - c) * s, up(c) + b * s];
    return v.map((x, k) => x + share * (to[k] - x));
  };
}
