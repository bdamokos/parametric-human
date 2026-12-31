// Open shoes on somebody who squats, kneels or sits. Whoever stands on their soles is raised by them. A body that a
// seat or a knee carries stays where it is, and its legs make room for the shoes: they bend a little more, or the shin
// turns about the knee that is on the floor. A foot in the air doesn't move at all, the shoe goes along with it.
import { MathUtils, Vector3 } from 'three';
import { X, Y, Z, rotation, sides } from '../shared/limb-rig.mjs';
import { headingOf } from './open-motion.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
// How far shoes bend at the ball, in radians. Straps get out of the way of the instep, a vamp that covers the toes gets
// caught between them and the instep.
const MOST = { sandal: 1.1, flip_flop: 1.1, slipper: 1, mule: .8, mary_jane: .8, slingback: .8 };
export const mostOf = ({ style }) => MOST[style];

/** How far the toes of a pose are bent back. */
export function bentBack({ foot, toe }) {
  const { x, w } = foot.clone().invert().multiply(toe);
  return -2 * Math.atan2(w < 0 ? -x : x, Math.abs(w));
}

/**
 * Read what carries the body in a pose. `still` says from 0 to 1 how far that is something else than the soles, and each
 * side has `planted` for a foot on the floor, `kneels` for a knee there with the toes behind it, `bent` for a leg that
 * is not straight or lies, and `pitch` for how far its heel is up.
 */
export function readStance(rig, { legs }, lasts, floor, seat) {
  const long = rig.legLength, low = (y, near, far) => 1 - smoothstep(y - floor, near * long, far * long), p = new Vector3();
  const out = { still: seat ? 1 : 0 }, middle = {};
  for (const side of sides) {
    const { hip, knee, ankle, foot, toe } = legs[side], last = lasts[side], joint = last.joint.clone().sub(last.ankle).applyQuaternion(foot).add(ankle);
    let sole = Infinity;
    for (const { x, z } of last.outline) {
      p.set(x, 0, z);
      if (z > last.ball) p.sub(last.joint).applyQuaternion(toe).add(joint);
      else p.sub(last.ankle).applyQuaternion(foot).add(ankle);
      sole = Math.min(sole, p.y);
    }
    // Toes that point down or lie on their backs don't carry anybody.
    const planted = low(sole, .025, .08) * smoothstep(p.copy(Y).applyQuaternion(toe).y, .3, .6), kneels = planted * low(knee.y, .12, .22);
    const along = ankle.clone().sub(hip).normalize(), bent = Math.max(smoothstep(knee.clone().sub(hip).projectOnPlane(along).length(), .05 * long, .15 * long), smoothstep(1 + along.y, .15, .4));
    out[side] = { planted, kneels, bent, pitch: Math.asin(clamp(-p.copy(Z).applyQuaternion(foot).y, -1, 1)) };
    out.still = Math.max(out.still, kneels, low(hip.y, .2, .28));
    middle[side] = ankle.clone().lerp(joint, .5).setY(0);
  }
  // Whoever is not over the feet on the floor sits, or leans on something. People who rise from a chair come over their
  // feet just as they leave it.
  const body = rig.pelvis.b.getWorldPosition(new Vector3()).lerp(rig.spine.at(-1).b.getWorldPosition(p), .5).setY(0), way = middle.right.clone().sub(middle.left);
  const over = clamp(body.clone().sub(middle.left).dot(way) / Math.max(1e-6, way.lengthSq()), 1 - out.left.planted, out.right.planted);
  out.still = Math.max(out.still, smoothstep(body.distanceTo(middle.left.addScaledVector(way, over)), .22 * long, .34 * long));
  return out;
}

/** How a shoe lies on the foot of a pose: its frame `q` and how far it bends. */
export function shoeOn(leg, { planted, kneels, pitch }, shoe) {
  // The heel of the shoe points the foot down.
  const rise = shoe.bed.angle, most = mostOf(shoe);
  const toes = bentBack(leg), slope = clamp(pitch - rise, 0, most), back = lerp(rise * (1 - planted), pitch - slope, kneels);
  return { q: leg.foot.clone().multiply(rotation(X, -back)), flex: clamp(lerp(toes - rise * (1 - planted), slope, kneels), 0, most) };
}

/** Where a shoe goes that stands at `origin` with the foot at `ankle`, both in the world: with the foot, onto the floor, or so far along the shin that the knee stays on it. */
export function setShoe(origin, ankle, leg, { planted, kneels }, shin) {
  origin.lerp(origin.clone().add(leg.ankle).sub(ankle), 1 - planted);
  if (!kneels) return origin;
  const { knee } = leg, way = leg.ankle.clone().sub(knee).setY(0).normalize(), up = ankle.y - knee.y;
  const at = knee.clone().addScaledVector(way, Math.sqrt(Math.max(0, shin * shin - up * up))).sub(ankle).setY(0);
  return origin.addScaledVector(at, kneels);
}
