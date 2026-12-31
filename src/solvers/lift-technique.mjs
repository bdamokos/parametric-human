// How a parcel is lifted, from a back that is kept straight to the stoop of tired
// people: with less bend in the knees and hips the lumbar spine takes the rest, and
// the legs straighten before the trunk. Sources: docs/activities.md.
import { Quaternion, Vector3 } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { at } from './activity-pose.mjs';
import { X } from './locomotion-rig.mjs';
import { readPusher } from './push-force.mjs';

const G = 9.81;
// How far the chest can bend forwards against the pelvis, in degrees.
const RANGE = 60;
// Share of the body mass above the lowest lumbar disc, its centre as a share of the
// way from there to the shoulders, and the lever of the back muscles in metres.
const UPPER = .53, CENTRE = .66, LEVER = .06;

/** The movement for a `fatigue` from 0 to 1, with a load as a share of 20 kg. Lengths are shares of the leg. */
export function liftTechnique(fatigue, load) {
  const f = fatigue, drop = .47;
  return {
    drop, back: .22 + .03 * load + .07 * f, tilt: .49 - .07 * f,
    lean: 44 + 3 * load + 31 * f,
    // Rested people straighten the knees and the trunk together. Tired ones raise the hips first.
    bend: u => 1 - smooth((u - .06) / (.81 - .2 * f)),
    bow: u => 1 - smooth((u - .14 - .08 * f) / (.86 - .08 * f)),
  };
}

/**
 * How deep the hips go for the arms to reach as far as they do in the lift with a
 * straight back. `reachFor(drop)` poses the start and gives shoulder to box in metres.
 */
export function fitDepth(reachFor, wanted, { back }) {
  // The legs stay a little short of straight.
  let low = Math.max(.03, 1 - Math.sqrt(.975 ** 2 - back ** 2)), high = .47;
  if (reachFor(low) <= wanted) return low;
  for (let i = 0; i < 18; i++) { const mid = (low + high) / 2; if (reachFor(mid) > wanted) low = mid; else high = mid; }
  return high;
}

const turn = link => link.b.getWorldQuaternion(new Quaternion()).multiply(link.q.clone().invert());

/**
 * What the lower back does in the pose as it stands: `flexion` between pelvis and
 * chest in degrees and as a `share` of the range, the `moment` of the upper body and
 * the parcel about the lowest lumbar disc in N·m, and the `compression` there in N.
 */
export function lumbarLoad(rig, shoulders, box, mass) {
  const pelvis = turn(rig.pelvis), chest = turn(rig.spine.at(-1)), side = X.clone().applyQuaternion(pelvis);
  const between = pelvis.clone().invert().multiply(chest), flexion = 2 * Math.atan2(between.x, between.w) / degree;
  const disc = at(rig.spine[0].b), ahead = side.clone().cross(new Vector3(0, 1, 0)).normalize(), upper = UPPER * readPusher(rig.legLength).mass;
  const middle = disc.clone().lerp(shoulders, CENTRE), arm = p => p.clone().sub(disc).dot(ahead);
  const moment = G * (upper * arm(middle) + mass * arm(box)), up = shoulders.clone().sub(disc).normalize().y;
  return { flexion, share: clamp(flexion / RANGE, 0, 1), moment, compression: Math.abs(moment) / LEVER + G * (upper + mass) * Math.max(0, up) };
}
