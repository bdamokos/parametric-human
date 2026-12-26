// What the trunk carries as it leans and moves, for the body and the solvers alike.
import { Quaternion, Vector3 } from 'three';
import { finite } from '../math.mjs';

/** Gravity less the acceleration of the body, in g and in the axes of the upright trunk. */
export function trunkLoad(skeleton, name, acceleration = [0, 0, 0]) {
  const at = skeleton.bones.findIndex(bone => bone.name === name), rest = new Quaternion();
  if (at < 0) throw new RangeError('Missing tissue joint ' + name);
  skeleton.boneInverses[at].clone().invert().decompose(new Vector3(), rest, new Vector3());
  const [x, y, z] = acceleration, now = skeleton.bones[at].getWorldQuaternion(new Quaternion());
  return new Vector3(-finite(x), -9.81 - finite(y), -finite(z)).applyQuaternion(rest.normalize().multiply(now.invert())).divideScalar(9.81);
}
