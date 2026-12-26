import { Vector3 } from 'three';
import { planManipulation } from './manipulation.mjs';
import { planFootsteps } from './footstep-pose.mjs';
import { finite, handSide } from './vectors.mjs';
import { checkObjectOptions } from './object-options.mjs';

function purchaseFood(human, object, options, sign) {
  const [handle] = object.handles;
  const turns = handle.yawDeg === undefined && handle.style === 'pinch' && handle.point === undefined
    ? [0, -15, 15, -30, 30, -45, 45] : [0];
  let first;
  for (const degrees of turns) {
    // Both pads can turn about a round food without changing the purchase.
    // Try the closest bearings if the wrist runs out of sideways travel.
    const candidate = degrees
      ? { ...object, handles: [{ ...handle, yawDeg: sign * degrees }] } : object;
    try {
      return planManipulation(human, candidate, options);
    } catch (error) {
      if (!(error instanceof RangeError) || !error.message.startsWith('No reachable grip for ')) throw error;
      first ??= error;
    }
  }
  throw first;
}

export function planDining(human, object, options = {}) {
  checkObjectOptions(options, ['hand', 'mode', 'seatY', 'tableY', 'pose', 'position', 'walk']);
  const { hand = 'right', mode = 'standing', seatY = .45, tableY, position, walk } = options;
  let { pose = {} } = options;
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
  const standingHeight = motion.type === 'sip' ? .90 : chest.y - .075;
  const table = finite(tableY ?? (seated ? seatY + .30 : standingHeight), 'tableY');
  let route;
  if (walking) {
    route = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 3.2 }, speed: 1.03,
      ...walk, armSwing: { [hand]: false }, headLead: false });
    object = { ...object, motion: { ...motion, held: true } };
  }
  const x = motion.course || motion.type === 'cut' ? 0 : motion.type === 'sip' ? .26 : .09;
  // Set a dish on the midline, leaving space between the near rim
  // and the table edge. Drinks can sit on the side of the lifting hand.
  const distance = walking ? .67 : motion.course ? (seated ? .87 : .79) : seated ? .76 : .70;
  const origin = position ?? [chest.x + sign * x * reach, walking ? chest.y - .066 : table,
    chest.z + distance * reach];
  // Leave the forefinger and thumb room beside the dish, including on
  // a short arm where a fixed fraction of reach falls inside the rim.
  const supportX = motion.course ? Math.max(.22, .32 * reach) : .32 * reach;
  const supportPoint = seated && object.handles.length === 1
    ? new Vector3(chest.x - sign * supportX, table, chest.z + .7 * reach) : undefined;
  const settings = { hand, position: origin, pose, route, supportPoint };
  const plan = motion.handheld && object.handles.length === 1
    ? purchaseFood(human, object, settings, sign) : planManipulation(human, object, settings);
  return { ...plan, object, tableY: walking ? undefined : table, route };
}
