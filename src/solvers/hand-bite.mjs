// A bite from something held in the hand: the teeth close on it, sink in and
// hold while the hand pulls the rest away. The hand then lies down beside the
// plate and the jaw goes on alone.
import { Quaternion, Vector3 } from 'three';
import { chewing } from './chewing.mjs';
import { shifting, wandering } from './table-gaze.mjs';
import { clamp } from './vectors.mjs';

const LIFT = 1.20;
// Seconds after the food has arrived between the teeth.
const SINK = [-.10, .22], TEAR = .31, PULL = .30, SHUT = .60, LEAVE = .54, BACK = 1.20, REST = 1.4;
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const turned = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);

export function handBite(motion, part, hand, ease) {
  if (!part) throw RangeError('A bite taken by hand needs a part with a bite length');
  const s = hand === 'right' ? -1 : 1, chew = chewing('hand', 1, ease);
  const cut = (part.center?.[1] ?? 0) + part.height / 2 - part.bite;
  // Upright between the pads, tipped towards the diner. At the mouth the end
  // points straight in between the teeth, from the side of the hand.
  const start = turned(X, -.30).premultiply(turned(Z, .16 * s));
  const end = turned(X, -1.15).premultiply(turned(Y, .15 * s));
  // The rest lies in the hand beside the plate, nearer the diner, its end
  // turned inwards.
  const lying = new Vector3(-.30, 0, .95 * s).normalize(), aside = new Vector3(s * .045, .013, -.04);
  const swallowed = LIFT + SHUT + chew.duration, duration = swallowed + REST;
  const look = wandering('hand', [[LIFT + SHUT + .2, duration]], ease);
  return {
    duration, bites: [LIFT], checkpoints: [0, .35, .68, .94, LIFT, LIFT + TEAR + PULL, LIFT + LEAVE + .5 * BACK, duration],
    at(seconds) {
      const t = clamp(seconds, 0, duration), close = t - LIFT, since = close - SHUT;
      const travel = ease(t / LIFT) * ease((LEAVE + BACK - close) / BACK);
      const ready = ease(t / (LIFT - .1)) * ease((LEAVE + .75 - close) / .75);
      const sunk = ease((close - SINK[0]) / (SINK[1] - SINK[0]));
      const pull = ease((close - TEAR) / PULL) * travel;
      const { jaw, sway, clench, cheek, full, swallow } = chew.at(since);
      const gape = .84 * ease((close + .55) / .42) * (1 - .40 * sunk) * (1 - ease((close - TEAR - .06) / .18));
      const seal = ease((close - TEAR - .05) / (SHUT - TEAR - .07)) * (1 - ease((t - swallowed) / .3));
      const rotation = start.clone().slerp(end, travel), along = Y.clone().applyQuaternion(rotation);
      const idle = ease((close - LEAVE - .45) / (BACK - .30));
      const settle = ease((close - LEAVE - BACK) / .70);
      rotation.slerp(turned(lying, 1.05 + .07 * Math.sin(1.07 * t) + .04 * Math.sin(1.9 * t + 1)), idle);
      rotation.multiply(turned(Y, .14 * s * settle));
      const whole = rotation.clone();
      // Pull down and away and twist, until the last of the crust lets go.
      const tug = along.multiplyScalar(-.036 * pull).add(new Vector3(0, -.014 * pull, 0));
      rotation.multiply(turned(Y, .32 * s * pull)).premultiply(turned(X, .16 * pull));
      const offset = new Vector3(s * .012, .030, 0).lerp(aside, idle).multiplyScalar(1 - travel)
        .addScaledVector(new Vector3(s * .020, .050, -.012), 4 * travel * (1 - travel));
      offset.y += .008 * idle * (1 - settle);
      offset.z -= .014 * settle;
      return {
        approach: travel, ready, bow: 1, gape, wide: 1 - sunk, strip: 0, jaw, sway, clench, cheek, full, swallow, seal, handheld: true,
        // The head holds against the pull and nods once as the food gives.
        brace: Math.sin(Math.PI * clamp((close - TEAR + .22) / .52, 0, 1)) ** 2,
        regard: look(t), shift: shifting(t), glance: ease((close - SHUT - .2) / .7), eaten: Number(close >= SHUT), rotation, offset, tug,
        mouthful: { cut, squeeze: .32 * sunk * (1 - .75 * ease((close - TEAR) / .13)), torn: close >= TEAR, rotation: whole.toArray() },
      };
    },
  };
}

// Hold the line of the bite between the teeth. The mouthful keeps that place
// when the rest leaves.
export function meetHand(p, move, { lower, upper, inward }) {
  const { mouthful, tug } = move, turn = new Quaternion().fromArray(mouthful.rotation);
  const teeth = lower.clone().lerp(upper, .5).addScaledVector(inward, .0105);
  teeth.sub(new Vector3(0, mouthful.cut, 0).applyQuaternion(turn));
  p.sub(move.offset).lerp(teeth, move.approach).add(move.offset);
  mouthful.position = p.toArray();
  // Turn the rest about the bite, not about its far end.
  p.add(new Vector3(0, mouthful.cut, 0).applyQuaternion(turn)).sub(new Vector3(0, mouthful.cut, 0).applyQuaternion(move.rotation)).add(tug);
}
