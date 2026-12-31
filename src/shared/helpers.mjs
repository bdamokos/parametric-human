import { Matrix4, Quaternion } from 'three';
import { contract } from '../contract.mjs';
import { Y } from '../math.mjs';
import { followKnuckle } from './hand-model.mjs';
import { followForearms } from './forearm-twist.mjs';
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
