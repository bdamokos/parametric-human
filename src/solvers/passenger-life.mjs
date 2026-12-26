// What a person who stands in a vehicle does all the time: feels a push build up
// and braces for it, sways, shifts the weight from leg to leg, answers the shaking of the
// floor with trunk and head, and looks around. Read at any time in any order.
// No Three.js. Metres, seconds, radians. Method: docs/passengers.md.
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { samplePosturalSway, sampleMotorNoise, sampleStance } from './motor-variability.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { table } from './rolling.mjs';

const HZ = 60;
// A push is felt as it builds up over so many seconds, free of the shaking.
// People brace from `from` m/s² on, and with all they have at `full`. They see it
// coming between the two times of `ahead`, and let go in about `after` seconds.
const FEEL = .16, BRACE = { from: .55, full: 1.7, ahead: [.3, .5], after: .9 };
// In a push beyond these people crouch for as long as it lasts.
const CROUCH = { from: 1.9, full: 3.2 };
// Trunk, head and hanging arms as damped pendulums under the shaking floor:
// cycles per second, damping and gain. An arm also answers the push itself.
const TRUNK = { rate: 1.5, damping: .35, gain: 1.5 }, HEAD = { rate: 2.1, damping: .5, gain: 1 }, ARM = { rate: .95, damping: .24, gain: 1.15 };
// Degrees of a wandering look, and of a glance that comes every `slot` seconds.
const LOOK = { yaw: 5, pitch: 2.2, slot: 6.5, often: .65, near: 13, far: 34 };

const pendulum = ({ rate, damping, gain }, length, push, count) => {
  const w = 2 * Math.PI * rate, dt = 1 / (4 * HZ), list = [0];
  for (let i = 0, x = 0, v = 0; i < 4 * (count - 1); i++) {
    v += dt * (-w * w * x - 2 * damping * w * v - gain * push(i / 4) / length);
    x += dt * v;
    if (i % 4 === 3) list.push(x);
  }
  return table(list, 1 / HZ);
};

export function planLife({ motion, duration, seed, legLength, size = 1 }) {
  const key = keyOf(seed, 90), count = Math.ceil(duration * HZ) + 1, shaken = {}, slow = {}, near = Math.round(FEEL * HZ), each = f => Array.from({ length: count }, (_, i) => f(i));
  const raw = each(i => motion(Math.min(duration, i / HZ))), hard = [];
  for (const k of ['x', 'z']) {
    const list = raw.map(a => a[k] ?? 0);
    slow[k] = each(i => { let sum = 0, all = 0; for (let d = -near; d <= near; d++) { const w = near + 1 - Math.abs(d); sum += w * list[clamp(i + d, 0, count - 1)]; all += w; } return sum / all; });
    const at = u => { const i = Math.min(count - 1, Math.floor(u)); return list[i]; }, even = u => slow[k][Math.min(count - 1, Math.floor(u))], rest = u => at(u) - even(u);
    shaken[k] = { trunk: pendulum(TRUNK, legLength, rest, count), head: pendulum(HEAD, .8 * legLength, u => rest(Math.max(0, u - .07 * HZ)), count),
      arms: [1, 1.09].map(pace => pendulum({ ...ARM, rate: pace * ARM.rate }, .75 * legLength, at, count)) };
  }
  const ahead = BRACE.ahead[0] + (BRACE.ahead[1] - BRACE.ahead[0]) * draw(key, 1);
  // Up before the push by so many seconds, and slowly down after it.
  const envelope = ({ from, full }, early, after) => {
    const strength = each(i => smooth((Math.hypot(slow.x[i], slow.z[i]) - from) / (full - from))), list = [], span = Math.round(early * HZ), ease = Math.round(.13 * HZ);
    for (let i = 0, now = 0; i < count; i++) {
      let most = 0;
      for (let d = 0; d <= span; d += 2) most = Math.max(most, strength[Math.min(count - 1, i + d)]);
      list.push(now = most > now ? most : now + (most - now) * 2.5 / (after * HZ));
    }
    return table(each(i => { let sum = 0, all = 0; for (let d = -ease; d <= ease; d++) { const w = (1 - (d / (ease + 1)) ** 2) ** 2; sum += w * list[clamp(i + d, 0, count - 1)]; all += w; } return sum / all; }), 1 / HZ);
  };
  const brace = envelope(BRACE, ahead + .12, BRACE.after), crouch = envelope(CROUCH, .05, .8);
  const read = { x: table(slow.x, 1 / HZ), z: table(slow.z, 1 / HZ) }, deep = .75 + .5 * draw(key, 2), leg = .7 + .6 * draw(key, 3);
  // Where the eyes want to be: a slow drift, and now and then a glance aside.
  const look = t => {
    const drift = (channel, most) => most * sampleMotorNoise(t, { seed: key, channel, slowest: .09, fastest: .4 }).value, calm = 1 - .85 * brace(t);
    let yaw = drift(70, LOOK.yaw), pitch = drift(71, LOOK.pitch);
    for (let k = Math.floor(t / LOOK.slot) - 1; k <= t / LOOK.slot; k++) if (draw(key, k, 5) < LOOK.often) {
      const from = (k + .55 * draw(key, k, 6)) * LOOK.slot, long = .7 + 1.6 * draw(key, k, 7), way = (draw(key, k, 8) < .5 ? -1 : 1) * (LOOK.near + (LOOK.far - LOOK.near) * draw(key, k, 9) ** 1.5), on = smooth((t - from) / .38) * (1 - smooth((t - from - .38 - long) / .5));
      yaw += on * way; pitch += on * 6 * (draw(key, k, 10) - .4);
    }
    return { yaw: size * calm * yaw, pitch: size * calm * pitch };
  };
  return {
    brace, crouch,
    // The push that comes, in m/s², while the body gets ready for it.
    coming: t => { const s = Math.min(duration, t + ahead); return { x: read.x(s), z: read.z(s) }; },
    // The centre of the body and the hips: metres to the left and ahead, and how
    // far the hips drop on the side with less weight, in radians, left side up.
    stand(t) {
      const sway = samplePosturalSway(t, { seed: key, amount: size, fastest: 1.7 }), { load } = sampleStance(t, { seed: key, restlessness: 2.4 }), quiet = 1 - .7 * brace(t);
      return { x: sway.x + size * quiet * leg * .017 * legLength * load, z: sway.z, drop: size * quiet * leg * 2.6 * degree * load, down: .026 * legLength * deep * brace(t) };
    },
    trunk: t => ({ x: size * shaken.x.trunk(t), z: size * shaken.z.trunk(t) }),
    arm: (side, t) => { const k = side === 'left' ? 0 : 1; return { x: soft(shaken.x.arms[k](t)), z: soft(shaken.z.arms[k](t)) }; },
    // The head goes after the eyes and steadies itself against the shaking.
    head(t) {
      const { yaw, pitch } = look(Math.max(0, t - .14)), now = look(t);
      return { tilt: { x: size * shaken.x.head(t), z: size * shaken.z.head(t) }, yaw: .62 * yaw * degree, pitch: .55 * pitch * degree, eyes: { yaw: now.yaw - .62 * yaw, pitch: now.pitch - .55 * pitch } };
    },
  };
}
const soft = x => .3 * Math.tanh(x / .3);
