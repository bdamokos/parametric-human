// Coming to rest. Nobody stops on the last footfall: the trunk carries on over
// the feet and swings back, the arms swing out their last stroke, and the
// weight settles between both legs. Closed forms, so any moment can be drawn.
import { Vector3 } from 'three';

const smooth = x => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

const clamp = x => Math.min(1, Math.max(0, x));

// A damped spring released at x with speed v. `rate` in radians per second.
export function ring(t, x, v, rate, damping) {
  const d = rate * Math.sqrt(1 - damping * damping);
  return Math.exp(-damping * rate * t) * (x * Math.cos(d * t) + (v + damping * rate * x) / d * Math.sin(d * t));
}

const HIPS = [4.2, .8], ARMS = [4.9, .42], CHEST = [6.4, .3], TRUNK = [5.4, .42];

// People put the last foot down with the hips still a hand's breadth behind
// the mark and a quarter of their speed left, and spend a second closing in.
const BEHIND = .29, CLOSING = .59, LAST_STROKE = .62;
export function planArrival({ steps, knots, legLength, goal, paceScale = 1 }) {
  const close = steps.at(-1), before = knots.at(-2), last = knots.at(-1), time = Math.sqrt(legLength / .82) / paceScale;
  const start = close.start, feet = last.time, end = feet + 1.4 * time;
  const travel = last.center.clone().sub(before.center), rest = goal ?? last.center;
  const speed = travel.length() / Math.max(.2 / paceScale, last.time - before.time), earlier = knots.at(-3);
  const pace = earlier ? before.center.distanceTo(earlier.center) / (before.time - earlier.time) : speed;
  const velocity = travel.lengthSq() > 1e-8 ? travel.normalize().multiplyScalar(Math.min(.8 * speed, .31 * pace, .42 * paceScale)) : new Vector3();
  const near = rest.clone().addScaledVector(velocity, -BEHIND / paceScale);
  // The brake comes early: the hips are well behind the braking foot as it
  // lands, lose most of their speed at once and then close in gently.
  const step = steps.at(-2), dt = last.time - before.time;
  if (step?.kind === 'walk' && velocity.lengthSq()) {
    const way = velocity.clone().normalize(), room = near.clone().sub(before.center).dot(way), even = clamp((pace / paceScale - .3) / .3) * (1 - Math.min(1, (step.edge ?? 0) + (close.edge ?? 0)));
    const late = even * Math.min(.15 * legLength, Math.max(0, CLOSING * pace * dt - room));
    before.center.addScaledVector(way, -late);
    if (earlier && knots.length > 4) earlier.center.addScaledVector(way, -.3 * late);
    for (const i of [-4, -3, -2]) {
      const a = knots.at(i - 1), k = knots.at(i), b = i === -2 ? { center: near, time: last.time } : knots.at(i + 1);
      if (late && a && b && knots.length + i > 0) k.velocity = b.center.clone().sub(a.center).multiplyScalar((i === -2 ? 1.08 : 1) / (b.time - a.time));
    }
  }
  // The arms swing with the speed, so the last stroke is a short one.
  if (step?.kind === 'walk') before.swing = (before.swing ?? 1) * LAST_STROKE;
  last.center = near;
  last.velocity = velocity.clone();
  // Radians the trunk leans back to brake, more from a fast walk.
  const brace = Math.min(.13, Math.max(0, .11 * (pace / paceScale - .56)));
  const arrival = { start, feet, end, time, velocity, center: rest, behind: BEHIND / paceScale, brace };
  arrival.table = braking(knots, arrival);
  return arrival;
}

const fade = (a, t) => 1 - smooth((t - a.feet - .5 * (a.end - a.feet)) / (.5 * (a.end - a.feet)));

// Offset of the hips from the mark after the last foot is down.
export function settleHips(a, t, offset, speed, [rate, damping] = HIPS) {
  return ring(t - a.feet, offset, speed, rate / a.time, damping) * fade(a, t);
}
// The arms hang from the shoulders: from the last full stroke they swing free.
export const settleArms = (a, t, x, v) => ring(t - a.start, x, v, ARMS[0] / a.time, ARMS[1]) * fade(a, t);
export const settleChest = (a, t, x) => ring(t - a.start, x, 0, CHEST[0] / a.time, CHEST[1]) * fade(a, t);

// The trunk answers braking like a sprung pendulum on the hips. The past
// decides, so solve it once for the whole walk and look the angle up.
const STEP = 1 / 120;
function braking(knots, a) {
  const [w, z] = [TRUNK[0] / a.time, TRUNK[1]], table = [0];
  let angle = 0, rate = 0, i = 0, prior = null;
  for (let t = 0; t < a.end; t += STEP) {
    while (i + 2 < knots.length && knots[i + 1].time < t) ++i;
    const speed = speedAt(knots, i, t, a);
    const slowing = prior === null ? 0 : Math.min(0, (speed - prior) / STEP);
    prior = speed;
    rate += STEP * (-w * w * angle - 2 * z * w * rate - .8 * slowing);
    angle += STEP * rate;
    table.push(angle);
  }
  return table;
}
function speedAt(knots, i, t, a) {
  if (t >= a.feet) return a.velocity.length() * Math.exp(-6 * (t - a.feet));
  const p = knots[i], q = knots[i + 1], dt = q.time - p.time, u = Math.min(1, Math.max(0, (t - p.time) / dt));
  const v = q.center.clone().sub(p.center).multiplyScalar(6 * u * (1 - u) / dt)
    .addScaledVector(p.velocity, 1 - 4 * u + 3 * u * u).addScaledVector(q.velocity, 3 * u * u - 2 * u);
  return v.length();
}
export function trunkCarry(a, t) {
  const x = Math.min(a.table.length - 1.001, Math.max(0, t / STEP)), i = Math.floor(x), u = x - i;
  return (a.table[i] * (1 - u) + a.table[i + 1] * u) * fade(a, t);
}
// People lean back as the braking foot lands and are upright again when the
// other one joins it.
export const trunkBrace = (a, t) => -a.brace * smooth((t - a.start) / (.55 * a.time) + 1) * (1 - smooth((t - a.start) / (.48 * a.time)));
