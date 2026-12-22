import { Matrix4, Quaternion } from 'three';
import { contract } from './contract.mjs';
import { Y } from './math.mjs';
import { halfTurn } from './shared/hand-model.mjs';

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
    halfTurn(this.quaternion, rest, limb.quaternion);
    updateMatrix.call(this);
  };
}

// The helpers take a share of their limb's swing and optionally its twist.
// Figures without helper joints get a driver that does nothing.
export function createHelperDriver({ bones, skeleton, lod }) {
  const rig = skeleton ?? lod?.[0]?.find(mesh => mesh.skeleton)?.skeleton;
  const links = [];
  for (const [name, { follows, share, includeTwist }] of Object.entries(contract.skeleton.helpers)) {
    const helper = bones[name], limb = bones[follows];
    if (!helper || !limb) continue;
    const rest = restRotation(helper, rig);
    if (digit.test(name)) {
      follow(helper, limb, rest);
      continue;
    }
    links.push({
      helper, limb, share, includeTwist, side: name.endsWith('_l') ? 1 : -1,
      rest, inverse: rest.clone().invert(), axis: Y.clone().applyQuaternion(rest),
    });
  }
  const swing = new Quaternion(), axis = Y.clone();
  return function driveHelpers() {
    for (const { helper, limb, share, includeTwist, side, rest, inverse, axis: from } of links) {
      if (includeTwist) {
        // Pick the quaternion hemisphere centred on a quarter turn
        // forwards about the clavicle's +Y axis. Its dot product with
        // the arm rotation is (w - side*y) / sqrt(2). This keeps the
        // half turn inside a forward reach even with axial twist.
        swing.copy(limb.quaternion).multiply(inverse).normalize();
        const sign = swing.w - side * swing.y < 0 ? -1 : 1;
        helper.quaternion.set(swing.x, swing.y, swing.z, swing.w + sign).normalize();
      } else {
        swing.setFromUnitVectors(from, axis.copy(Y).applyQuaternion(limb.quaternion).normalize());
        helper.quaternion.identity().slerp(swing, share);
      }
      helper.quaternion.multiply(rest);
      helper.updateMatrixWorld(true);
    }
  };
}
