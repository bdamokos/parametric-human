import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';

// The turn of the palm runs along the forearm, from none at the elbow to nearly all
// of it at the wrist. Three joints carry the skin and take their shares of the whole
// turn, wherever a solver has put it: in the forearm, in the wrist or in both.
const live = new WeakSet(), name = (k, side) => 'lowerarm_twist_0' + k + '_' + side;
export const forearmTwists = side => [0, 1, 2].map(k => name(k, side));
// The joint that turns with the forearm's skin at the wrist, for what is worn there.
export const wristCarrier = (bones, side) => bones[name(2, side)] ? name(2, side) : 'lowerarm_' + side;
// Where the three stand between elbow and wrist. The skin between two of them goes with both.
export const FOREARM_STATIONS = forearmTwists('l').map(name => contract.skeleton.helpers[name].at);
// The weights of the three in a sleeve, `share` along the forearm. Cloth keeps to the hinge
// where the elbow folds it, turns with the arm further down and lies still again at the cuff.
export function clothTurn(share) {
  const u = 2 * MathUtils.smoothstep(share, 0, FOREARM_STATIONS[2]);
  return [Math.max(0, 1 - u), 1 - Math.abs(1 - u), Math.max(0, u - 1)];
}
const lay = new Quaternion(), swing = new Quaternion(), from = new Vector3(), to = new Vector3(), axis = new Vector3();
const twist = q => { const a = 2 * Math.atan2(q.x * axis.x + q.y * axis.y + q.z * axis.z, q.w); return a - 2 * Math.PI * Math.round(a / (2 * Math.PI)); };

// How far palm and forearm have turned about the forearm since the bind pose, in radians.
export function forearmTurn(lower, hand, rest, still) {
  axis.copy(hand.position).normalize();
  from.copy(axis).applyQuaternion(rest);
  to.copy(axis).applyQuaternion(lower.quaternion);
  const elbow = twist(lay.copy(rest).invert().multiply(swing.setFromUnitVectors(from, to).invert()).multiply(lower.quaternion));
  return { elbow, wrist: twist(lay.copy(hand.quaternion).multiply(swing.copy(still).invert())) };
}

// Solvers write forearm and hand directly, so each helper reads both whenever the scene updates.
export function followForearms(skeleton) {
  const at = new Map(skeleton.bones.map((b, i) => [b.name, i]));
  const bind = name => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(skeleton.boneInverses[at.get(name)])).invert();
  for (const s of ['l', 'r']) {
    if (!at.has(name(0, s))) continue;
    const lower = skeleton.bones[at.get('lowerarm_' + s)], hand = skeleton.bones[at.get('hand_' + s)];
    const rest = bind(lower.parent.name).invert().multiply(bind(lower.name)), still = bind(lower.name).invert().multiply(bind(hand.name));
    for (const own of forearmTwists(s)) {
      const helper = skeleton.bones[at.get(own)], { turn } = contract.skeleton.helpers[own], { updateMatrix } = helper;
      if (live.has(helper)) continue;
      live.add(helper);
      helper.updateMatrix = function () {
        const { elbow, wrist } = forearmTurn(lower, hand, rest, still);
        this.quaternion.setFromAxisAngle(axis, turn * (elbow + wrist) - elbow);
        updateMatrix.call(this);
      };
    }
  }
}
