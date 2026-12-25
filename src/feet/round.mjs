// The end of a toe as one round surface. The bases draw it with a few flat faces,
// and a finer mesh between them only divides those. Here a rod with a round cap is
// laid through the skin, from the middle joint on, and every point comes to it.
const { max, min, abs, exp, log } = Math;
// How boxy a slice across the toe is, 2 is an ellipse. Seen from above the cap is an
// ellipse, seen from the side the back of the toe stays straight for longer.
const BOX = 2.35, BACK = 1.3;
// The middle of a slice lies a little below half its height.
const LOW = .44;

/**
 * Fit the rod to `skin`, points spread evenly over the end of a toe as [across, along, up].
 * `from` is where the round begins, `cap` how long the cap is and `press` how much the pad gives.
 * Returns the way onto it, `[x, y, z] => [x, y, z]`, the height of its back and its middle.
 */
export function roundEnd(skin, { from, cap, press }) {
  const tip = skin.reduce((most, p) => max(most, p[1]), -Infinity), start = tip - cap, rows = [];
  for (let y = from - 1; y < start + .35 * cap; y += .5) {
    const ring = skin.filter(p => abs(p[1] - y) < 1.2);
    if (ring.length < 8) continue;
    const ends = k => ring.reduce(([a, b], p) => [min(a, p[k]), max(b, p[k])], [Infinity, -Infinity]), [x0, x1] = ends(0), [z0, z1] = ends(2);
    rows.push([(y - start) / cap, [(x0 + x1) / 2, (x1 - x0) / 2, z0 - press, z1]]);
  }
  // Each measure runs along the toe as a parabola.
  const measures = [0, 1, 2, 3].map(k => {
    const A = [0, 1, 2].map(i => [0, 1, 2, 3].map(j => i === j ? 1e-3 : 0));
    for (const [t, m] of rows) { const f = [1, t, t * t]; for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) A[i][j] += f[i] * f[j]; A[i][3] += f[i] * m[k]; } }
    for (let i = 0; i < 3; i++) for (let r = 0; r < 3; r++) if (r !== i) { const s = A[r][i] / A[i][i]; for (let j = i; j < 4; j++) A[r][j] -= s * A[i][j]; }
    const w = A.map((row, i) => row[3] / row[i]);
    return t => w[0] + w[1] * t + w[2] * t * t;
  });
  // Past the start of the cap the slices keep their size and only the cap closes them.
  const sliceAt = y => {
    const t = (y - start) / cap, s = .22, held = t - s * log(1 + exp((t - .1) / s)), [x, wide, low, high] = measures.map(m => m(held));
    const z = low + LOW * (high - low);
    return { x, wide, z, up: high - z, down: z - low };
  };
  const capped = y => max(0, y - start) / cap;
  const onto = ([x, y, z]) => {
    const { x: mx, wide, z: mz, up, down } = sliceAt(y), a = (x - mx) / wide, c = (z - mz) / (z > mz ? up : down), b = capped(y);
    const across = (abs(a) ** BOX + abs(c) ** BOX) ** (1 / BOX) || 1e-6, share = c > 0 ? (c / across) ** 2 : 0, power = 2 + BACK * share;
    const size = (across ** power + b ** power) ** (1 / power) || 1e-6;
    return [mx + (x - mx) / size, b ? start + (y - start) / size : y, mz + (z - mz) / size];
  };
  const back = (x, y) => {
    const { x: mx, wide, z, up } = sliceAt(y), left = max(0, 1 - min(1, capped(y)) ** (2 + BACK)) ** (1 / (2 + BACK));
    return z + up * max(0, left ** BOX - min(1, abs(x - mx) / wide) ** BOX) ** (1 / BOX);
  };
  return { onto, back, sliceAt, tip };
}
