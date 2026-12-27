// What the trunk carries as it leans and moves, for the body and the solvers alike.
import { Quaternion, Vector3 } from 'three';
import { EARTH_GRAVITY, resolveGravity } from './gravity.mjs';
import { finite } from '../math.mjs';

/** Gravity less the acceleration of the body, in g and in the axes of the upright trunk. */
export function trunkLoad(skeleton, name, acceleration = [0, 0, 0], gravity) {
  const at = skeleton.bones.findIndex(bone => bone.name === name), rest = new Quaternion();
  if (at < 0) throw new RangeError('Missing tissue joint ' + name);
  skeleton.boneInverses[at].clone().invert().decompose(new Vector3(), rest, new Vector3());
  const [x, y, z] = acceleration, now = skeleton.bones[at].getWorldQuaternion(new Quaternion());
  const { vector, earth } = resolveGravity(gravity);
  const load = earth ? new Vector3(-finite(x), -EARTH_GRAVITY - finite(y), -finite(z))
    : vector.sub(new Vector3(finite(x), finite(y), finite(z)));
  return load.applyQuaternion(rest.normalize().multiply(now.invert())).divideScalar(EARTH_GRAVITY);
}
