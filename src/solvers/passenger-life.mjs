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
// A push that builds up slowly can be seen coming. One that changes by more than `from`
// m/s³ over `near` seconds is a jolt: nobody braces before it, and the muscles take
// `answer` seconds to do anything about it.
const JOLT = { from: 9, near: .1, answer: .1 };
// In a push beyond these people crouch for as long as it lasts.
const CROUCH = { from: 1.9, full: 3.2 };
// Trunk, head and hanging arms as damped pendulums under the shaking floor:
// cycles per second, damping and gain. An arm also answers the push itself.
const TRUNK = { rate: 1.5, damping: .35, gain: 1.5 }, HEAD = { rate: 2.1, damping: .5, gain: 1 }, ARM = { rate: .95, damping: .24, gain: 1.15 };
// Degrees of a wandering look, and of a glance that comes every `slot` seconds.
const LOOK = { yaw: 6, pitch: 2.4, slot: 4.8, often: .8, near: 20, far: 44 };
// A push gets steady in about `steady` seconds. While it changes by more than `from` m/s²,
// and most of all at `full`, the knees give and both legs carry.
const GIVE = { steady: .5, from: .2, full: .95, after: .3 };
// How far the hips go over the leg with more weight, as a share of the leg, how many degrees
// they drop on the other side, and how often the legs take turns to keep the balance.
const WEIGHT = { shift: .036, drop: 7, turns: 4.2 };
// Without a hold the legs do all the work. The weight goes over further and more often and
// never waits between the legs, and ankles, hips and shoulders correct the balance each at
// their own pace: `ankles` times the sway of quiet standing, `load` as a share of the weight, and
// degrees. The arms hang a little away from the body (`out`, `bend`) and answer a tilt.
const FREE = { shift: .041, drop: 10.5, turns: 5.6, ankles: 1.7, load: .22, hips: 1.5, shoulders: 1.7, out: 5, bend: 9, arms: 4 };
// A free hand comes up now and then, once in `slot` seconds at most.
const HANDY = { slot: 4.6, often: .75 };

// The moments at which a jolt begins, as numbers of samples.
function joltsIn(push) {
  const near = Math.round(JOLT.near * HZ), away = (i, j) => Math.hypot((push[i].x ?? 0) - (push[j].x ?? 0), (push[i].z ?? 0) - (push[j].z ?? 0)), out = [];
  for (let i = 0, on = false; i + near < push.length; i++) {
    const hard = away(i + near, i) > JOLT.from * JOLT.near;
    if (hard && !on) { let j = i + 1; while (away(j, i) < .1) j++; out.push(j); }
    on = hard;
  }
  return out;
}

const pendulum = ({ rate, damping, gain }, length, push, count) => {
  const w = 2 * Math.PI * rate, dt = 1 / (4 * HZ), list = [0];
  for (let i = 0, x = 0, v = 0; i < 4 * (count - 1); i++) {
    v += dt * (-w * w * x - 2 * damping * w * v - gain * push(i / 4) / length);
    x += dt * v;
    if (i % 4 === 3) list.push(x);
  }
  return table(list, 1 / HZ);
};

export function planLife({ motion, duration, seed, legLength, size = 1, free = false }) {
  const key = keyOf(seed, 90), count = Math.ceil(duration * HZ) + 1, shaken = {}, slow = {}, near = Math.round(FEEL * HZ), each = f => Array.from({ length: count }, (_, i) => f(i)), ease = Math.round(.13 * HZ), late = ease + Math.round(JOLT.answer * HZ);
  const raw = each(i => motion(Math.min(duration, i / HZ))), jolts = joltsIn(raw);
  // The moment `d` after `i`, or the last one before a jolt that nobody can know of at `i`.
  const seen = (i, d, late = 0) => clamp((jolts.find(j => i < j + late && i + d >= j) ?? i + d + 1) - 1, 0, count - 1);
  const calm = list => each(i => { let sum = 0, all = 0; for (let d = -ease; d <= ease; d++) { const w = (1 - (d / (ease + 1)) ** 2) ** 2; sum += w * list[clamp(i + d, 0, count - 1)]; all += w; } return sum / all; });
  for (const k of ['x', 'z']) {
    const list = raw.map(a => a[k] ?? 0);
    slow[k] = each(i => { let sum = 0, all = 0; for (let d = -near; d <= near; d++) { const w = near + 1 - Math.abs(d); sum += w * list[seen(i, d)]; all += w; } return sum / all; });
    const at = u => { const i = Math.min(count - 1, Math.floor(u)); return list[i]; }, even = u => slow[k][Math.min(count - 1, Math.floor(u))], rest = u => at(u) - even(u);
    shaken[k] = { trunk: pendulum(TRUNK, legLength, rest, count), head: pendulum(HEAD, .8 * legLength, u => rest(Math.max(0, u - .07 * HZ)), count),
      arms: [1, 1.09].map(pace => pendulum({ ...ARM, rate: pace * ARM.rate }, .75 * legLength, at, count)) };
  }
  const ahead = BRACE.ahead[0] + (BRACE.ahead[1] - BRACE.ahead[0]) * draw(key, 1);
  // Up before the push by so many seconds, and slowly down after it.
  const envelope = (push, { from, full }, early, after) => {
    const strength = each(i => smooth((push(i) - from) / (full - from))), list = [], span = Math.round(early * HZ);
    for (let i = 0, now = 0; i < count; i++) {
      let most = 0;
      for (let d = 0; d <= span; d += 2) most = Math.max(most, strength[seen(i, d, late)]);
      list.push(now = most > now ? most : now + (most - now) * 2.5 / (after * HZ));
    }
    return table(calm(list), 1 / HZ);
  };
  const strong = i => Math.hypot(slow.x[i], slow.z[i]), brace = envelope(strong, BRACE, ahead + .12, BRACE.after), crouch = envelope(strong, CROUCH, .05, .8);
  // What is new in the push.
  const known = { x: slow.x[0], z: slow.z[0] }, news = each(i => Math.hypot(...['x', 'z'].map(k => { const more = slow[k][i] - known[k]; known[k] += more / (GIVE.steady * HZ); return more; })));
  const give = envelope(i => news[i], GIVE, ahead + .12, GIVE.after);
  const coming = ['x', 'z'].map(k => { const list = each(i => slow[k][seen(i, Math.round(ahead * HZ), late)]); return table(jolts.length ? calm(list) : list, 1 / HZ); }), deep = .75 + .5 * draw(key, 2), leg = free ? .9 + .25 * draw(key, 3) : .7 + .6 * draw(key, 3);
  const { shift, drop, turns } = free ? FREE : WEIGHT, noise = (t, channel, slowest, fastest) => size * sampleMotorNoise(t, { seed: key, channel, slowest, fastest }).value;
  // The small corrections of somebody without a hold. The shoulders go against the hips.
  const hips = t => free ? { x: noise(t, 80, .22, .9), z: noise(t, 81, .2, .8) } : { x: 0, z: 0 };
  const righting = t => { if (!free) return { x: 0, z: 0 }; const hip = hips(t - .12); return { x: -degree * (FREE.hips * hip.x + FREE.shoulders * noise(t, 82, .3, 1.2)), z: -degree * (FREE.hips * hip.z + FREE.shoulders * noise(t, 83, .25, 1)) }; };
  // Where the eyes want to be: a slow drift, and now and then a glance aside.
  const look = t => {
    const drift = (channel, most) => most * sampleMotorNoise(t, { seed: key, channel, slowest: .09, fastest: .4 }).value, calm = 1 - .85 * brace(t);
    let yaw = drift(70, LOOK.yaw), pitch = drift(71, LOOK.pitch);
    for (let k = Math.floor(t / LOOK.slot) - 1; k <= t / LOOK.slot; k++) if (draw(key, k, 5) < LOOK.often) {
      const from = (k + .55 * draw(key, k, 6)) * LOOK.slot, long = .7 + 1.6 * draw(key, k, 7), way = (draw(key, k, 8) < .5 ? -1 : 1) * (LOOK.near + (LOOK.far - LOOK.near) * draw(key, k, 9) ** 1.5), on = smooth((t - from) / .38) * (1 - smooth((t - from - .38 - long) / .5));
      yaw += on * way; pitch += on * 6 * (draw(key, k, 10) - .4);
    }
    // Now and then they go down to a hand that comes up.
    const down = hand('left', t) + hand('right', t);
    return { yaw: size * calm * (yaw * (1 - .7 * down) + 9 * (hand('left', t) - hand('right', t))), pitch: size * calm * (pitch + 17 * Math.max(0, down - .45)) };
  };
  // How far a free hand has come up, from 0 to 1.
  const hand = (side, t) => {
    let up = 0;
    for (let k = Math.floor(t / HANDY.slot) - 1; k <= t / HANDY.slot; k++) if (draw(key, k, 11) < HANDY.often && (draw(key, k, 12) < .5) === (side === 'left')) {
      const from = (k + .4 * draw(key, k, 13)) * HANDY.slot, long = .5 + 1.2 * draw(key, k, 14);
      if (from > 0) up += (.4 + .6 * draw(key, k, 15)) * smooth((t - from) / .75) * (1 - smooth((t - from - .75 - long) / .9));
    }
    return size * (1 - brace(t)) * up;
  };
  return {
    brace, crouch, give, hand,
    // The push that comes, in m/s², while the body gets ready for it.
    coming: t => ({ x: coming[0](t), z: coming[1](t) }),
    // The centre of the body and the hips: metres to the left and ahead, and how
    // far the hips drop on the side with less weight, in radians, left side up.
    stand(t) {
      const sway = samplePosturalSway(t, { seed: key, amount: size * (free ? FREE.ankles : 1), fastest: 1.7 }), stance = sampleStance(t, { seed: key, restlessness: turns, fidgets: 0, ...free && { stays: 0 } }).load, load = free ? stance + FREE.load * hips(t).x : stance, quiet = 1 - .5 * give(t);
      return { x: sway.x + size * quiet * leg * shift * legLength * load, z: sway.z, drop: size * quiet * leg * drop * degree * load, down: .02 * legLength * deep * give(t) };
    },
    trunk(t) { const own = righting(t); return { x: size * shaken.x.trunk(t) + own.x, z: size * shaken.z.trunk(t) + own.z }; },
    // How a hanging arm swings, and how far it goes out and bends to keep the balance.
    arm(side, t) {
      const k = side === 'left' ? 0 : 1, swing = { x: soft(shaken.x.arms[k](t)), z: soft(shaken.z.arms[k](t)), out: 0, bend: 0 };
      if (!free) return swing;
      // The arm on the high side goes out.
      const { x } = righting(t - .1), high = Math.max(0, (k ? 1 : -1) * x / degree);
      return { ...swing, z: swing.z + degree * FREE.arms * noise(t, 84 + k, .2, .8), out: size * degree * (FREE.out + 1.6 * high + .5 * FREE.arms * Math.max(-1.5, noise(t, 86 + k, .2, .8))), bend: size * (FREE.bend + FREE.arms * Math.max(-2, noise(t, 88 + k, .2, .8))) };
    },
    // The head goes after the eyes and steadies itself against the shaking.
    head(t) {
      const { yaw, pitch } = look(Math.max(0, t - .14)), now = look(t);
      return { tilt: { x: size * shaken.x.head(t), z: size * shaken.z.head(t) }, yaw: .62 * yaw * degree, pitch: .55 * pitch * degree, eyes: { yaw: now.yaw - .62 * yaw, pitch: now.pitch - .55 * pitch } };
    },
  };
}
const soft = x => .3 * Math.tanh(x / .3);
