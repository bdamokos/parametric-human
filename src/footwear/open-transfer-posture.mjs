// Support for a buckle operation, in world metres. Keep the working foot
// registered to its shoe while the other leg steps back or rests by it.
import { MathUtils, Vector3 } from 'three';
import { Y, rotation } from '../shared/limb-rig.mjs';
import { visitLowest } from '../shared/lowest.mjs';
import { seatBottom } from '../shared/seat-contact.mjs';
import { pitch, seated } from './open-motion.mjs';
import { mostOf } from './open-stance.mjs';

const { smoothstep } = MathUtils;
const sign = side => side === 'left' ? 1 : -1;

// Use the kneecap and the start of the shin, including skin under clothes.
function kneeBottom(mesh, knee, length) {
  const p = new Vector3();
  let low = Infinity;
  visitLowest(mesh, () => low, i => {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
    if (p.distanceToSquared(knee) < (.18 * length) ** 2) low = Math.min(low, p.y);
  }, undefined, mesh.geometry.userData.fullIndex);
  return low;
}

function stepBack(leg, start, end, heading, weight, { rearLast, rearFrame, supportOf, bendSole, floorY }) {
  // Lift the foot clear first. Set the toes down before the knee arrives,
  // keeping them still during the last part of the descent.
  const step = smoothstep(weight, 0, .82), swing = 4 * step * (1 - step);
  const level = (rearFrame?.floor ?? floorY) + .064 * (leg.a + leg.b) * swing;
  const ankle = start.ankle.clone().lerp(end, step);
  const turn = start.heading.clone().slerp(heading, step);
  const support = swing ? 0 : 1;
  if (rearFrame) {
    // The sole bends as far as it can, with its front flat on the floor. Recover the ankle in
    // that shoe's frame, including the offset of a raised heel, before placing the pair.
    const { shoe, q, origin } = rearFrame, most = mostOf(shoe), flex = most * step;
    q.slerp(heading.clone().multiply(pitch(most)), step);
    rearFrame.bend = bendSole(shoe, flex);
    const target = seated(rearLast, shoe.bed, new Vector3(), q, 0, 0, support, flex);
    origin.copy(ankle).sub(target.ankle);
    origin.y = level - supportOf(shoe.model, q, false);
    target.ankle.add(origin);
    target.heading = turn;
    return target;
  }
  // Bare toes can extend at the ball. The calibrated sole follows the
  // moving contact from the metatarsal heads towards the toe pads.
  const heelLift = 1.56, angle = heelLift * step, toeBend = 1.18, bend = toeBend * step;
  const foot = start.foot.clone().slerp(heading.clone().multiply(pitch(heelLift)), step);
  const toe = start.toe.clone().slerp(heading.clone().multiply(pitch(heelLift - toeBend)), step);
  const height = leg.sole?.(-angle, bend).height ?? rearLast.ankle.y;
  ankle.y = level + height + (start.ankle.y - floorY - leg.height) * (1 - step);
  return { ankle, heading: turn, foot, toe, support, plantarflexion: 0, mtp: bend };
}

// How far the knees open for a seat this many leg lengths high, from 0 to 1.
export const knees = height => smoothstep(height, .32, .52);

export function placeTransferLegs(rig, options) {
  const { base, targets, shift, foot, style, weight = 0, floorY, seatHeight, seatAnchor, rearLast, rearFrame } = options;
  const rear = rearLast.side, front = targets[foot], back = targets[rear];
  const { left, right } = base.legs, length = rig.legLength;
  const across = left.hip.clone().sub(right.hip).setY(0).normalize(), forward = across.clone().cross(Y);
  const mid = left.hip.clone().lerp(right.hip, .5);
  const out = across.clone().multiplyScalar(sign(foot));
  const sitting = seatHeight != null, amount = sitting ? 1 : weight;
  const posture = base.posture = { standing: 1 - amount, stance: { ...targets } };
  const anchor = sitting ? seatAnchor : front.ankle;
  const hips = anchor.clone().addScaledVector(forward, -.505 * length).addScaledVector(out, -.03 * length);
  // Open the knee to give the trunk room while keeping the arms on either side.
  const turnout = style === 'slingback' ? .16 : (sitting && style === 'mary_jane' ? .13 : .11);
  // On a chair the trunk comes down between the knees.
  const open = sitting ? knees(seatHeight / length) : 0;
  front.heading = front.heading.clone().multiply(rotation(Y, sign(foot) * (turnout * amount + .42 * open)));

  if (sitting) {
    // The stool is fixed to the shoe's original position, independent of
    // the foot entering or leaving it. Fit the clothed seat to its surface.
    const seat = hips.setY(floorY + seatHeight);
    shift.copy(seat).sub(mid).addScaledVector(Y, .11 * length);
    const rest = seat.clone().addScaledVector(forward, .52 * length).addScaledVector(out, -.19 * length);
    const move = rest.sub(back.ankle).setY(0);
    back.ankle = back.ankle.clone().add(move);
    rearFrame?.origin.add(move);
    back.heading = back.heading.clone().multiply(rotation(Y, sign(rear) * (.24 + .3 * open)));
    posture.adjust = () => seat.y - seatBottom(rig.pelvis.skeleton, seat, forward, length);
    return { seat };
  }

  // A near-horizontal front thigh, shin folded back on the other side.
  // Use the rear knee to set the final height, not the height of the heel.
  hips.y = floorY + .46 * length;
  shift.lerp(hips.clone().sub(mid), weight);
  const rearHip = base.legs[rear].hip.clone().sub(mid).add(hips);
  // Leave room between the supporting knee and the loose end of a strap
  // on the floor. The rear leg steps a little outward as well as back.
  const end = rearHip.addScaledVector(forward, -.20 * length).addScaledVector(out, -.044 * length);
  const heading = rotation(Y, Math.atan2(forward.x, forward.z) + .16 * sign(rear));
  const target = targets[rear] = stepBack(rig[rear], back, end, heading, weight, options);
  target.stepRise = target.ankle.y - back.ankle.y;
  let kneeY;
  if (weight > .75) posture.adjust = pass => {
    const low = kneeBottom(rearLast.mesh, target.knee, length);
    const ground = floorY + .001 * length;
    // Ease into contact from this frame's unconstrained IK solution.
    // The target stays fixed while refining the posed skin against it.
    if (!pass) kneeY = Math.max(ground, MathUtils.lerp(low, ground + .54 * length * (1 - weight), smoothstep(weight, .75, 1)));
    return .8 * (kneeY - low);
  };
}
