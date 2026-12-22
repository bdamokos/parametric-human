import { Quaternion, Vector3 } from 'three';
import { contract } from 'parametric-human';

const { kappa } = contract.pose;

// World direction in which an eye looks. In the bind pose the pupils point
// straight ahead and the line of sight runs towards the nose from there.
export function sight(human, side) {
  const { skeleton, bones } = human, bone = bones['eye_' + side], angle = kappa * Math.PI / 180;
  const fromBind = new Quaternion().setFromRotationMatrix(skeleton.boneInverses[skeleton.bones.indexOf(bone)]);
  return new Vector3(side === 'l' ? -Math.sin(angle) : Math.sin(angle), 0, Math.cos(angle))
    .applyQuaternion(fromBind).applyQuaternion(bone.getWorldQuaternion(new Quaternion()));
}
