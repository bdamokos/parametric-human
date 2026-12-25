// How far cloth or skin lies from a line through an arm, by the way along it and
// the turn round it.
import { MathUtils, Vector3 } from 'three';

const { clamp, lerp } = MathUtils;
const step = .01, turns = 16;

// The line runs through `elbow` along `axis`, `from` metres to `to`. A place `v`,
// seen from the elbow, turns into its way out from the line.
export function line({ elbow, axis, from, to }) {
  const across = new Vector3(0, 0, 1).cross(axis).normalize(), front = axis.clone().cross(across);
  return { elbow, rows: Math.ceil((to - from) / step) + 1, row: t => (t - from) / step, place(v) {
    const t = v.dot(axis);
    v.addScaledVector(axis, -t);
    return [t, (Math.atan2(v.dot(across), v.dot(front)) / (2 * Math.PI) + 1) % 1 * turns];
  } };
}

// The furthest of these points in each place, or their mean, evened out over places
// without a point of their own.
export function girth(points, ids, { elbow, rows, row, place }, mean = false) {
  const v = new Vector3(), count = new Uint16Array(rows * turns);
  let far = new Float32Array(rows * turns);
  for (const i of ids) {
    const [t, turn] = place(v.fromArray(points, 3 * i).sub(elbow)), at = Math.round(row(t)), k = at * turns + Math.round(turn) % turns;
    if (at < 0 || at >= rows) continue;
    far[k] = mean ? far[k] + v.length() : Math.max(far[k], v.length());
    count[k]++;
  }
  if (mean) far = far.map((sum, k) => sum / (count[k] || 1));
  const at = (row, turn) => far[clamp(row, 0, rows - 1) * turns + (turn + turns) % turns];
  for (let pass = 0; pass < 3; pass++) far = far.map((own, k) => {
    const row = Math.floor(k / turns), turn = k % turns, near = [own, at(row - 1, turn), at(row + 1, turn), at(row, turn - 1), at(row, turn + 1)].filter(Boolean);
    return near.length ? near.reduce((a, b) => a + b) / near.length : 0;
  });
  return (t, turn) => {
    const f = clamp(row(t), 0, rows - 1), a = Math.floor(f), b = Math.floor(turn);
    return lerp(lerp(at(a, b), at(a, b + 1), turn - b), lerp(at(a + 1, b), at(a + 1, b + 1), turn - b), f - a);
  };
}
