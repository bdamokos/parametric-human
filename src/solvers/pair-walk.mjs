// Two walks with one clock, for people who hold on to each other. World metres,
// +Y up, seconds.
import { CatmullRomCurve3, MathUtils, Vector3 } from 'three';
import { planFootsteps } from './footstep-pose.mjs';

const { clamp, lerp } = MathUtils;

// The hold evens out the steps, so only the pace and their length go with the age.
export const profileOf = ({ gait }) => gait ? { profile: gait.profile } : {};

// Plan both along `points` at one pace. `shifts` says how far each walks to the
// left of the way (`aside`) and after the other (`behind`).
export function walkTogether({ points, figures, shifts, speed, variability, seed }) {
  const middle = new CatmullRomCurve3(points.map(p => new Vector3(p.x, 0, p.z)));
  const across = u => { const t = middle.getTangentAt(Math.max(0, u)); return new Vector3(t.z, 0, -t.x); };       // to the walkers' left
  const length = middle.getLength(), straight = points.length === 2, stations = straight ? [0, 1] : [0];
  if (!straight) for (let i = 1, n = Math.max(4, Math.ceil(length / .8)); i <= n; i++) stations.push(i / n);
  const yaw = u => { const t = middle.getTangentAt(Math.max(0, u)); return Math.atan2(-t.x, t.z); };
  // The way goes back straight from its first point.
  const pointAt = u => u < 0 ? middle.getPointAt(0).addScaledVector(middle.getTangentAt(0), u * length) : middle.getPointAt(Math.min(1, u));
  const plans = {}, tables = {};
  for (const [i, side] of ['left', 'right'].entries()) {
    const { aside, behind = 0 } = shifts[side], late = behind / length, figure = figures[side];
    const way = stations.map(u => pointAt(u - late).addScaledVector(across(u - late), aside));
    const plan = plans[side] = planFootsteps({ skeleton: figure.skeleton, ...profileOf(figure), startPos: way[0], waypoints: way.slice(1, -1),
      targetPos: way.at(-1), startYaw: yaw(-late), targetYaw: yaw(1 - late), speed, seed: seed + i, variability: variability[side] ?? 0 });
    // Time against progress along the middle of the way.
    const rows = [[0, 0]];
    let from = 0;
    for (const knot of plan.knots) {
      let best = from, gap = Infinity;
      for (let u = from; u <= Math.min(1, from + .25 + 1.5 / length); u += .02 / length) {
        const d = pointAt(u - late).distanceToSquared(knot.center);
        if (d < gap) [gap, best] = [d, u];
      }
      from = best;
      if (best > rows.at(-1)[1] + 1e-4 && knot.time > rows.at(-1)[0]) rows.push([knot.time, best]);
    }
    rows.at(-1)[1] = 1;
    if (rows.at(-1)[0] < plan.duration) rows.push([plan.duration, 1 + 1e-6]);
    tables[side] = rows;
  }
  const timeAt = (rows, s) => {
    let i = 1;
    while (i < rows.length - 1 && rows[i][1] < s) i++;
    const [[t0, a], [t1, b]] = [rows[i - 1], rows[i]];
    return lerp(t0, t1, clamp((s - a) / (b - a), 0, 1));
  };
  // One clock for both: the mean of the two at the same progress.
  const clock = [];
  for (let i = 0, n = Math.ceil(length / .1); i <= n; i++) {
    const s = i / n * (1 + 1e-6), tl = timeAt(tables.left, s), tr = timeAt(tables.right, s);
    clock.push([(tl + tr) / 2, tl, tr]);
  }
  return { plans, clock, duration: clock.at(-1)[0], length };
}

// The time of each of the two walks at one moment of the shared clock.
export function timesAt(clock, t) {
  let i = 1;
  while (i < clock.length - 1 && clock[i][0] < t) i++;
  const [a, b] = [clock[i - 1], clock[i]], u = clamp((t - a[0]) / Math.max(1e-9, b[0] - a[0]), 0, 1);
  return { left: lerp(a[1], b[1], u), right: lerp(a[2], b[2], u) };
}
