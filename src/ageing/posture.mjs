// The upright stance of an older person: the upper back curves more and the
// head sits further forward, with a level gaze. The figure at rest gets this
// shape, so gaits, reaches and clothes start from it.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { applyJointMaps } from '../proportions.mjs';

export const STANCE = 'stance';
const rad = Math.PI / 180;
const turn = (degrees, height) => new Matrix3().setFromMatrix4(new Matrix4().makeRotationX(degrees * rad)).multiply(new Matrix3().set(1, 0, 0, 0, height, 0, 0, 0, 1));

// The rotation of each part of the trunk, in degrees forward. The low back
// leans the other way, which keeps the head over the feet. The neck is measured
// against the vertical, so its angle already counts the back below it.
function turns({ stoop, headForward }) {
  const back = -.22 * stoop, middle = back + .35 * stoop, top = back + stoop;
  return { spine_01: back, spine_02: middle, spine_03: top, neck_01: headForward };
}

function maps(bones, amounts, at) {
  const list = new Map(), angles = turns(amounts), level = new Matrix3();
  // The discs of the trunk lose height.
  const height = 1 - amounts.shorter / 1000 / at('neck_01').distanceTo(at('spine_01'));
  const visit = (bone, parent, matrix) => {
    const { name } = bone;
    if (name in angles) matrix = turn(angles[name], name === 'neck_01' ? 1 : height);
    // The head and the arms move with the trunk and keep their own direction.
    else if (/^(head|upperarm_[lr]|thigh_[lr])$/.test(name)) matrix = level;
    const p = at(name), moved = p.clone().applyMatrix3(parent.matrix).add(parent.shift);
    const map = { matrix, shift: moved.sub(p.applyMatrix3(matrix)) };
    list.set(name, map);
    for (const child of bone.children) if (child.isBone) visit(child, map, matrix);
  };
  for (const bone of Object.values(bones)) if (!bone.parent?.isBone) visit(bone, { matrix: level, shift: new Vector3() }, level);
  return list;
}

/** Give a figure in its bind pose the stance of its age, or return null for the erect one of the base. */
export function* applyStance(parts, meta, identity, amounts, own) {
  if (!amounts || amounts.stoop < .1 && amounts.headForward < .1 && amounts.shorter < .1) return null;
  return yield* applyJointMaps(parts, meta, identity, STANCE, at => maps(parts.bones, amounts, at), own);
}
