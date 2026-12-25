// Shivering, as small offsets on top of any pose. Every sample is a pure function of
// a seed and a time, so frames can be drawn in any order and agree on any machine.
//
// Muscles that shiver keep up a low tremor of 4 to 8 beats a second, and in real cold
// stronger bursts ride on it, 6 to 12 a minute (Haman et al. 2004, J Physiol 556:305).
// The trunk, shoulders and jaw lead and the hands follow; legs stay still here, so that
// feet keep their hold on the ground. How far each joint moves is set by eye.
import { sin } from './exact-math.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';

const TURN = 6.283185307179586, { max, min } = Math;
const ease = x => {
  const u = min(1, max(0, x));
  return u * u * (3 - 2 * u);
};
function unit(x, name) {
  if (!Number.isFinite(x)) throw new TypeError('Expected ' + name + ' as a finite number');
  if (x < 0 || x > 1) throw new RangeError('Expected ' + name + ' from 0 to 1');
  return x;
}

// A beat that is never quite even: its rate wanders and it swells and fades. About -1 to 1.
function beat(t, key, rate) {
  const own = rate * (.92 + .16 * draw(key, 0)), wander = sampleMotorNoise(t, { seed: key, channel: 1, slowest: .4, fastest: 1.6 }).value;
  const swell = 1 + .35 * sampleMotorNoise(t, { seed: key, channel: 2, slowest: .5, fastest: 2 }).value;
  return max(.2, min(1.6, swell)) * (sin(TURN * (own * t + draw(key, 1)) + .8 * wander) + .3 * sin(TURN * (1.93 * own * t + draw(key, 2)) + 1.3 * wander)) / 1.3;
}

/** How strong the shivering is at a time, from 0 to 1: the low tremor and the bursts on it. */
function strength(t, seed, level) {
  const period = 11 - 5 * level, slot = Math.floor(t / period), key = keyOf(seed, 90);
  let burst = 0;
  for (let k = slot - 1; k <= slot + 1; k++) {
    const start = (k + .5 * draw(key, k, 0)) * period, long = 1.4 + 2.4 * draw(key, k, 1), at = t - start;
    burst = max(burst, (.6 + .4 * draw(key, k, 2)) * ease(at / .5) * ease((long - at) / .9));
  }
  return { tremor: .3 * ease(level / .5), burst: ease((level - .15) / .7) * burst };
}

/**
 * Offsets of the joints in degrees, and of the jaw as expression weights, at `t` seconds.
 * `level` is how hard the body shivers, `hunch` how far the shoulders come up and the
 * arms draw in against the cold, both from 0 to 1.
 */
export function sampleShivering(t, { seed = 0, level = .5, hunch = level } = {}) {
  if (!Number.isFinite(t)) throw new TypeError('Expected the time in seconds as a finite number');
  unit(level, 'level');
  unit(hunch, 'hunch');
  const { tremor, burst } = strength(t, seed, level), most = tremor + .9 * burst, rate = 5.4 + 2 * level;
  const shake = (channel, faster = 1) => most ? most * beat(t, keyOf(seed, 100 + channel), rate * faster) : 0;
  // The chest carries both arms along, a little later than itself.
  const chest = shake(0), lag = most ? most * beat(t - .02, keyOf(seed, 100), rate) : 0, out = { joints: {}, arms: {}, morphs: {} };
  out.joints.spine = { lean: .16 * chest + 3 * hunch, twist: .2 * shake(1), side: .06 * shake(2) };
  out.head = { pitch: .3 * lag + .12 * shake(3) + 2 * hunch, yaw: .28 * shake(4), tilt: .12 * shake(5) };
  for (const [i, side] of ['l', 'r'].entries()) {
    const own = k => shake(10 + 10 * i + k);
    out.joints['clavicle_' + side] = { lift: .7 * lag + .35 * own(0) + 7 * hunch, protract: .3 * own(1) + 7 * hunch };
    out.arms[side] = {
      shoulder: { raise: .45 * lag + .3 * own(2) + 5 * hunch, abduct: .35 * own(3) - 3 * hunch, twist: .5 * own(4) },
      elbow: { flex: .6 * own(5, 1.05) + 16 * hunch }, wrist: { flex: .9 * own(6, 1.1), abduct: .5 * own(7, 1.1), twist: 0 },
    };
  }
  // Teeth chatter in the bursts: the jaw hangs on clenched muscles and taps.
  const tap = .5 + .5 * beat(t, keyOf(seed, 130), 1.15 * rate) / 1.6;
  out.morphs = { expr_jaw_drop: max(0, min(.09, (.012 * tremor + .075 * ease((level - .3) / .5) * burst) * tap)), expr_jaw_clench: .35 * most, expr_neck_strain: .22 * burst + .1 * hunch };
  return out;
}

const plus = (a = {}, b) => ({ ...a, ...Object.fromEntries(Object.entries(b).map(([name, value]) => [name, (a[name] ?? 0) + value])) });

/**
 * A pose with shivering on top. Arms that the pose leads shake where they are, free ones
 * where they hang. A head that follows the `gaze` goes on following it.
 */
export function shiver(pose, t, options) {
  const { joints, head, arms, morphs } = sampleShivering(t, options), out = { ...pose, joints: { ...pose.joints }, morphs: { ...pose.morphs } };
  for (const [name, offset] of Object.entries(joints)) out.joints[name] = plus(out.joints[name], offset);
  const { gaze } = pose;
  if (gaze && !pose.joints?.head) out.gaze = { ...Array.isArray(gaze) || gaze.isVector3 ? { target: gaze } : gaze };
  if (out.gaze?.target) out.gaze.headOffset = plus(out.gaze.headOffset, head);
  else out.joints.head = plus(out.joints.head, head);
  const free = {};
  for (const [side, offsets] of Object.entries(arms)) {
    const led = ['shoulder_', 'elbow_', 'wrist_'].some(name => pose.joints?.[name + side]), name = side === 'l' ? 'left' : 'right';
    if (led) for (const [part, offset] of Object.entries(offsets)) out.joints[part + '_' + side] = plus(out.joints[part + '_' + side], offset);
    else free[name] = Object.fromEntries(Object.entries(offsets).map(([part, offset]) => [part, plus(pose.armOffset?.[name]?.[part], offset)]));
  }
  if (Object.keys(free).length) out.armOffset = { ...pose.armOffset, ...free };
  for (const [name, value] of Object.entries(morphs)) out.morphs[name] = min(1, (out.morphs[name] ?? 0) + value);
  return out;
}
