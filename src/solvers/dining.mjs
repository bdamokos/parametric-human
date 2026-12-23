import { Vector3 } from 'three';
import { planManipulation } from './manipulation.mjs';
import { planFootsteps } from './footstep-pose.mjs';
import { finite, handSide } from './vectors.mjs';

export function planDining(human, object, { hand = 'right', mode = 'standing', seatY = .45, tableY, pose = {}, position, walk } = {}) {
  handSide(hand);
  if (!['standing', 'seated', 'walking'].includes(mode)) throw RangeError('Expected standing, seated or walking');
  const seated = mode === 'seated', walking = mode === 'walking';
  const { motion } = object;
  if (!['cut', 'bite', 'sip'].includes(motion.type)) throw RangeError('Expected a dining motion');
  if (walking && motion.type !== 'sip') throw RangeError('Walking requires a drink');
  if (seated) {
    const hip = { raise: 91, abduct: 6 }, knee = { flex: 95 };
    pose = { seat: true, surfaceY: finite(seatY, 'seatY'), ...pose,
      joints: { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee, ...pose.joints } };
  }
  human.setPose(pose);
  const point = b => b.getWorldPosition(new Vector3());
  const { spine_03, upperarm_r, lowerarm_r, hand_r } = human.bones;
  const reach = point(upperarm_r).distanceTo(point(lowerarm_r)) + point(hand_r).distanceTo(point(lowerarm_r));
  const chest = point(spine_03), sign = hand === 'right' ? -1 : 1;
  const table = finite(tableY ?? (seated ? seatY + .30 : chest.y - .075), 'tableY');
  let route;
  if (walking) {
    route = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 3.2 }, speed: 1.03,
      ...walk, armSwing: { [hand]: false }, headLead: false });
    object = { ...object, motion: { ...motion, held: true } };
  }
  const x = motion.type === 'cut' ? 0 : motion.type === 'sip' ? .26 : .09;
  const origin = position ?? [chest.x + sign * x * reach, walking ? chest.y - .066 : table,
    chest.z + (walking ? .67 : seated ? .76 : .70) * reach];
  const supportPoint = seated && object.handles.length === 1
    ? new Vector3(chest.x - sign * .32 * reach, table, chest.z + .7 * reach) : undefined;
  const plan = planManipulation(human, object, { hand, position: origin, pose, route, supportPoint });
  return { ...plan, object, tableY: walking ? undefined : table, route };
}
