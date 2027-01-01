import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { Y } from '../math.mjs';
import { followKnuckle } from './hand-model.mjs';
import { shoulderGirdle } from './shoulder-girdle.mjs';

// Local rest rotation from the inverse binds, so the figure may already be posed.
function restRotation(bone, skeleton) {
  const at = b => skeleton?.boneInverses[skeleton.bones.indexOf(b)];
  const own = at(bone), parent = at(bone.parent);
  if (!own || !parent) return bone.quaternion.clone();
  return new Quaternion().setFromRotationMatrix(
    new Matrix4().extractRotation(parent.clone().multiply(own.clone().invert()))).normalize();
}

const digit = /^(thumb|index|middle|ring|pinky)_/, live = new WeakSet();

// Many solvers write finger joints directly. A digit helper therefore reads its
// joint whenever the scene updates, and never lags behind.
function follow(helper, limb, rest) {
  if (live.has(helper)) return;
  live.add(helper);
  const { updateMatrix } = helper;
  helper.updateMatrix = function () {
    followKnuckle(this, rest, limb);
    updateMatrix.call(this);
  };
}

// The leg helpers take a share of their limb's swing, the helpers of shoulder
// and elbow follow the arm on its blade. Figures without helper joints get a driver that does nothing.
// Whatever else follows the joints of a figure, such as its buttocks, comes along.
export function createHelperDriver(figure) {
  const { bones, skeleton, lod } = figure;
  const rig = skeleton ?? lod?.[0]?.find(mesh => mesh.skeleton)?.skeleton;
  const links = [], arms = [];
  for (const [name, { follows, share }] of Object.entries(contract.skeleton.helpers)) {
    const helper = bones[name], limb = bones[follows];
    if (!helper || !limb) continue;
    if (/^(upper|lower)arm_/.test(name)) {
      const side = name.at(-1);
      if (rig && !arms.includes(side)) arms.push(side);
      continue;
    }
    if (name.startsWith('hand_half_')) continue;
    const rest = restRotation(helper, rig);
    if (digit.test(name)) {
      follow(helper, limb, rest);
      continue;
    }
    links.push({ helper, limb, share, rest, axis: Y.clone().applyQuaternion(rest) });
  }
  if (rig) followForearms(rig);
  const girdle = arms.length ? shoulderGirdle(rig) : null;
  const swing = new Quaternion(), axis = Y.clone();
  return function driveHelpers() {
    for (const { helper, limb, share, rest, axis: from } of links) {
      swing.setFromUnitVectors(from, axis.copy(Y).applyQuaternion(limb.quaternion).normalize());
      helper.quaternion.identity().slerp(swing, share).multiply(rest);
      helper.updateMatrixWorld(true);
    }
    for (const side of arms) girdle.drive(side);
    figure.followJoints?.();
  };
}

// The turn of the palm runs along the forearm, from none at the elbow to nearly all
// of it at the wrist. Three joints carry the skin and take their shares of the whole
// turn, wherever a solver has put it: in the forearm, in the wrist or in both.
const turned = new WeakSet(), name = (k, side) => 'lowerarm_twist_0' + k + '_' + side;
export const forearmTwists = side => [0, 1, 2].map(k => name(k, side));
// The joint that turns with the forearm's skin at the wrist, for what is worn there.
export const wristCarrier = side => name(2, side);
// Where the three stand between elbow and wrist. The skin between two of them goes with both.
export const FOREARM_STATIONS = forearmTwists('l').map(name => contract.skeleton.helpers[name].at);
// The weights of the three in a sleeve, `share` along the forearm. Cloth keeps to the hinge
// where the elbow folds it, turns with the arm further down and lies still again at the cuff.
export function clothTurn(share) {
  const u = 2 * MathUtils.smoothstep(share, 0, FOREARM_STATIONS[2]);
  return [Math.max(0, 1 - u), 1 - Math.abs(1 - u), Math.max(0, u - 1)];
}
const lay = new Quaternion(), swing = new Quaternion(), from = new Vector3(), to = new Vector3(), axis = new Vector3();
const lead = new Vector3(), none = new Quaternion();
const twist = q => { const a = 2 * Math.atan2(q.x * axis.x + q.y * axis.y + q.z * axis.z, q.w); return a - 2 * Math.PI * Math.round(a / (2 * Math.PI)); };

// How far palm and forearm have turned about the forearm since the bind pose, in radians.
export function forearmTurn(lower, hand, rest, still) {
  axis.copy(hand.position).normalize();
  from.copy(axis).applyQuaternion(rest);
  to.copy(axis).applyQuaternion(lower.quaternion);
  const elbow = twist(lay.copy(rest).invert().multiply(swing.setFromUnitVectors(from, to).invert()).multiply(lower.quaternion));
  return { elbow, wrist: twist(lay.copy(hand.quaternion).multiply(swing.copy(still).invert())) };
}

// The skin of the wrist takes up the bend of the hand over this share of the forearm's length on each side.
export const WRIST_BEND = contract.skeleton.helpers.hand_half_l.bend;
// A joint half-way stands this far out on the curve, in the same measure. A quarter would be on
// it. A little more makes up for what a blend of joints takes from the flesh of a bend.
export const WRIST_OUT = .45 * WRIST_BEND;

// A joint in the wrist that goes half of the way with the hand and all of the way with its
// turn. It stands on a curve that leaves along the forearm and arrives along the hand, or
// the skin on both sides of it would fold to an edge.
export function halfWrist(half, hand, still) {
  axis.copy(hand.position).normalize();
  lay.copy(hand.quaternion).multiply(swing.copy(still).invert());
  to.copy(axis).applyQuaternion(lay);
  const angle = twist(lay);
  half.quaternion.copy(none).slerp(swing.setFromUnitVectors(axis, to), .5).multiply(lay.setFromAxisAngle(axis, angle)).multiply(still);
  half.position.copy(hand.position).addScaledVector(lead.subVectors(to, axis), WRIST_OUT * hand.position.length());
}

// Solvers write forearm and hand directly, so each helper reads both whenever the scene updates.
// Some of them update the hand alone and then measure its skin, which goes with the helpers too.
export function followForearms(skeleton) {
  const at = new Map(skeleton.bones.map((b, i) => [b.name, i]));
  const bind = name => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(skeleton.boneInverses[at.get(name)])).invert();
  for (const s of ['l', 'r']) {
    if (!at.has(name(0, s))) continue;
    const lower = skeleton.bones[at.get('lowerarm_' + s)], hand = skeleton.bones[at.get('hand_' + s)];
    const rest = bind(lower.parent.name).invert().multiply(bind(lower.name)), still = bind(lower.name).invert().multiply(bind(hand.name));
    const helpers = forearmTwists(s).map(own => skeleton.bones[at.get(own)]), { updateWorldMatrix } = hand, half = skeleton.bones[at.get('hand_half_' + s)];
    if (half && !turned.has(half)) {
      turned.add(half);
      const { updateMatrix } = half;
      half.updateMatrix = function () {
        halfWrist(this, hand, still);
        updateMatrix.call(this);
      };
      helpers.push(half);
    }
    if (!turned.has(hand)) hand.updateWorldMatrix = function (...how) {
      updateWorldMatrix.apply(this, how);
      for (const helper of helpers) helper.updateWorldMatrix(false, true);
    };
    turned.add(hand);
    for (const [k, own] of forearmTwists(s).entries()) {
      const helper = helpers[k], { turn } = contract.skeleton.helpers[own], { updateMatrix } = helper;
      if (turned.has(helper)) continue;
      turned.add(helper);
      helper.updateMatrix = function () {
        const { elbow, wrist } = forearmTurn(lower, hand, rest, still);
        this.quaternion.setFromAxisAngle(axis, turn * (elbow + wrist) - elbow);
        updateMatrix.call(this);
      };
    }
  }
}
