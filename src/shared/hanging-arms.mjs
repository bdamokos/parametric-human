import { Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { asCut } from './cloth.mjs';

// The fitted surface of a mesh with the arms hanging at the sides. Assets are
// bound with the arms out, and the shoulders swell by over a centimetre as the
// arms come down. Clothes count as they were cut.
const swings = new WeakMap();
export function restingPositions(figure, mesh) {
  const bound = asCut(mesh) ?? fittedPositions(mesh), points = Float32Array.from(bound), { skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = figure.skeleton;
  if (!swings.has(figure.skeleton)) {
    const at = name => new Vector3().setFromMatrixPosition(boneInverses[bones.indexOf(figure.bones[name])].clone().invert());
    swings.set(figure.skeleton, new Map(['l', 'r'].flatMap(side => {
      const joint = at('upperarm_' + side), arm = at('lowerarm_' + side).sub(joint).normalize();
      const turn = new Quaternion().setFromUnitVectors(arm, new Vector3(.14 * Math.sign(arm.x), -1, 0).normalize());
      return ['upperarm_', 'upperarm_half_', 'upperarm_twist_01_', 'upperarm_twist_02_', 'upperarm_fold_', 'lowerarm_half_'].map(name => name + side).map(name =>
        [bones.indexOf(figure.bones[name]), { joint, turn: new Quaternion().slerp(turn, contract.skeleton.helpers[name]?.share ?? 1) }]);
    })));
  }
  const swing = swings.get(figure.skeleton), p = new Vector3();
  for (let i = 0; i < skinIndex.count; i++) for (let k = 0; k < 4; k++) {
    const arm = swing.get(skinIndex.getComponent(i, k)), w = skinWeight.getComponent(i, k);
    if (!arm || !w) continue;
    // Each share moves the point from where it was bound.
    p.fromArray(bound, 3 * i).sub(arm.joint);
    const { x, y, z } = p;
    p.applyQuaternion(arm.turn);
    points[3 * i] += w * (p.x - x);
    points[3 * i + 1] += w * (p.y - y);
    points[3 * i + 2] += w * (p.z - z);
  }
  return points;
}
