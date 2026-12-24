// What the face of a full figure does of its own accord. It goes by the clock of
// the crowd, so that nobody blinks at the same point of every stride.
import { Quaternion } from 'three';
import { createRandom, mixSeed } from '../population/math.mjs';
import { smooth } from '../solvers/footstep-plan.mjs';
import { sampleEyeLife } from '../solvers/portrait-attention.mjs';

const degrees = 180 / Math.PI;
// Seconds for which somebody looks at the same spot, on average, and how far
// apart those spots lie: to the sides, and down to the ground ahead.
const stay = 2.4, wide = 16, low = 9;
// The eyes run ahead of a turning head by where it will be in `sooner` seconds,
// and by `most` degrees at the utmost. With turns above `far` the lids close.
const sooner = .2, most = 22, far = 14, quick = .03;
// Lids are shaped anew when an eye has turned this many degrees, a twentieth of
// a millimetre, or a lid has gone this share of its way.
const fine = .25, slight = .01;

// Returns what moves the eyes and lids on to a moment. `look` is how far the
// crowd has turned the head, as in `member.look`. What the `entry` of the pose
// says about eyes or lids stays as it is.
export function liveFace(human, seed) {
  const own = [...String(seed)].reduce((key, letter) => mixSeed(key, letter.codePointAt(0)), 0), draw = (i, channel) => createRandom(mixSeed(mixSeed(own, i), channel))(), was = [0, 0], lead = [0, 0];
  const balls = [human.bones?.eye_l, human.bones?.eye_r].filter(Boolean), held = balls.map(() => new Quaternion());
  let then = NaN, turning = false, shut = -Infinity, shown = null;
  const spot = (i, channel) => (draw(i, channel) + draw(i, channel + 1)) / 2;
  return (seconds, look, entry) => {
    const dt = seconds - then, goes = dt > 0 && dt < .25;
    if (!goes && dt !== 0) shut = -Infinity;
    if (dt !== 0) for (const k of [0, 1]) {
      const ahead = goes ? degrees * sooner * (look[k] - was[k]) / dt : 0;
      lead[k] = goes ? lead[k] + (most * Math.tanh(ahead / most) - lead[k]) * -Math.expm1(-dt / quick) : 0;
      was[k] = look[k];
    }
    then = seconds;
    const turns = Math.hypot(...lead), begins = !turning && turns > far;
    turning = turns > (turning ? far / 3 : far);
    if (begins) shut = seconds;
    const i = Math.floor(seconds / stay), on = smooth((seconds - stay * (i + .8 * draw(i, 0))) / .05), life = sampleEyeLife(seconds, { seed }), since = seconds - shut;
    const [yaw, pitch] = [[1, wide, .5], [3, low, .2]].map(([channel, size, middle], k) => {
      const from = spot(i - 1, channel), to = spot(i, channel);
      return size * (from + on * (to - from) - middle) + lead[k];
    });
    const eyes = { yaw: yaw + life.eyes.yaw, pitch: pitch + life.eyes.pitch }, blink = Math.max(life.blink, smooth(since / .07) * (1 - smooth((since - .12) / .16)));
    if (!entry && shown && Math.hypot(eyes.yaw - shown.eyes.yaw, eyes.pitch - shown.eyes.pitch) < fine && Math.abs(blink - shown.blink) < slight) {
      balls.forEach((ball, i) => ball.quaternion.copy(held[i]));
      return;
    }
    human.updateOptics({ ...!entry?.gaze && { eyes }, ...entry, morphs: { blink, ...entry?.morphs } });
    balls.forEach((ball, i) => held[i].copy(ball.quaternion));
    shown = entry ? null : { eyes, blink };
  };
}
