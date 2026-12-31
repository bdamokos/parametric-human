// The hands of somebody who falls towards a wall, a table or a rail: they reach for it, stay where they are while the
// body moves, and let go. See docs/recovery.md.
import { Quaternion, Vector3 } from 'three';
import { handModel } from '../shared/hand-model.mjs';
import { clamp, smooth } from './footstep-plan.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { lend } from './loan.mjs';
import { near } from './recovery-room.mjs';

const sign = side => side === 'left' ? 1 : -1, quintic = x => { const u = clamp(x); return u * u * u * (10 + u * (6 * u - 15)); };
// Seconds in which an arm goes back into its swing, and how far the hand first comes away. From the joint of the wrist to the skin of the palm, and to what lies in a
// closed hand.
const BACK = .4, OFF = .12, SKIN = .034, ROUND = .05;
// A hand that has no hold stays so far from a wall, and the last joint of the fingers so far from one that the hand lies on.
const CLEAR = .05, TIP = .014;

const chains = new WeakMap();
function chainOf(skeleton, side) {
  if (!chains.has(skeleton)) chains.set(skeleton, {});
  return chains.get(skeleton)[side] ??= skeleton.bones.filter(b => b.name.endsWith('_' + side[0]) && /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/.test(b.name));
}
const at = (skeleton, name) => skeleton.getBoneByName(name).getWorldPosition(new Vector3());

// How much of an arm belongs to its hold.
export const holdShare = ({ from, touch, leave }, t) => t < leave ? quintic((t - from) / (touch - from)) : quintic((leave - from) / (touch - from)) * (1 - smooth((t - leave) / BACK));

export function placeHands(skeleton, { hands }, t, yaw) {
  const ahead = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw)), left = new Vector3(Math.cos(yaw), 0, Math.sin(yaw));
  for (const hold of hands) {
    const share = t > hold.from && t < hold.leave + BACK ? holdShare(hold, t) : 0;
    if (!share) continue;
    const { side, way } = hold, s = side[0], out = new Vector3(hold.out.x, 0, hold.out.z), place = new Vector3(hold.at.x, hold.at.y, hold.at.z).addScaledVector(way === 'pushes' ? out : new Vector3(0, 1, 0), OFF * smooth((t - hold.leave) / (.5 * BACK))), shoulder = at(skeleton, 'upperarm_' + s), palm = handModel(skeleton, side).digits.middle[0].bindP.length() * skeleton.getBoneByName('hand_' + s).getWorldScale(new Vector3()).x;
    // The palm lies flat on a wall with the fingers up and on from the shoulder, and turns on its place as the body goes by. On a table and round a rail they
    // point away from the body.
    const up = new Vector3(0, 1, 0), beside = ahead.clone().addScaledVector(out, -ahead.dot(out)), fingers = way === 'pushes' ? up.clone().addScaledVector(beside, clamp(place.clone().sub(shoulder).dot(beside) / .3, -1, 1)).normalize() : out.clone().negate().addScaledVector(ahead, .25).setY(0).normalize();
    const normal = way === 'pushes' ? out.clone().negate() : new Vector3(0, -1, 0);
    const wrist = place.clone().addScaledVector(fingers, -.55 * palm).addScaledVector(normal, -(way === 'holds' ? ROUND : SKIN)), pole = shoulder.clone().lerp(wrist, .45).addScaledVector(left, sign(side) * .12).addScaledVector(out, .06).setY(Math.min(shoulder.y, wrist.y + .1) - .3);
    const bones = chainOf(skeleton, side), free = bones.map(b => b.quaternion.clone());
    solveHandChain(skeleton, side, { position: wrist, fingerDir: fingers, palmNormal: normal, elbowPole: pole, elbowFixed: true, grasp: way === 'holds' ? 'cylinder' : 'flat_palm' }, { spine: false });
    finish(skeleton, bones, free, share);
  }
}
function finish(skeleton, bones, free, share) {
  const q = new Quaternion();
  if (share < 1) bones.forEach((b, i) => b.quaternion.copy(q.copy(free[i]).slerp(b.quaternion, share)));
  bones[0].updateWorldMatrix(false, true);
  lend(skeleton, bones, free);
}

// An arm that swings beside a wall stays out of it.
export function keepOff(skeleton, { room, hands }, t, body) {
  const from = [body.x, body.z];
  for (const side of ['left', 'right']) {
    // Of a hand on its way to the wall, or on it, only the fingers can go into it.
    const held = Math.max(0, ...hands.filter(h => h.side === side && t > h.from && t < h.leave + BACK).map(h => holdShare(h, t))), clear = CLEAR + (TIP - CLEAR) * smooth(held);
    // A wrist that bends as the hand moves puts the fingers elsewhere again.
    for (let k = 0; k < 3; k++) {
      const s = side[0], [elbow, wrist, tip] = ['lowerarm_', 'hand_', 'middle_03_'].map(name => at(skeleton, name + s)), away = new Vector3();
      let most = 0;
      for (const thing of room) for (const p of [elbow, wrist, tip]) if (p.y < thing.top - .1 * held) {
        const { gap, out } = near(thing, [p.x, p.z], from), lacks = clear - gap;
        if (lacks > most) { most = lacks; away.set(out[0], 0, out[1]); }
      }
      if (most < .0005) break;
      const bones = chainOf(skeleton, side), free = bones.map(b => b.quaternion.clone()), hand = skeleton.getBoneByName('hand_' + s);
      solveHandChain(skeleton, side, { position: wrist.addScaledVector(away, most), quaternion: hand.getWorldQuaternion(new Quaternion()), elbowPole: elbow.addScaledVector(away, most), elbowFixed: true }, { spine: false });
      finish(skeleton, bones, free, smooth(most / .006));
    }
  }
}
