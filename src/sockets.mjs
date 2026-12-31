// Named places for hair, hats, jewellery and other attachments.
import { Matrix4, Object3D, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { Y, Z, worldPoint } from './math.mjs';

// What is worn at a wrist turns with the skin there.
const carrier = (bones, name, bone) => name.startsWith('wrist_') && bones['lowerarm_twist_02_' + name.at(-1)] ? 'lowerarm_twist_02_' + name.at(-1) : bone;

// Create it in the bind pose, after rebind. Returns socket(name), which gives an
// Object3D that follows the body. 'figure' sockets start out aligned with the
// figure. 'limb' sockets have +Y along the limb, away from the trunk.
export function createSockets({ root, bones, meta }, identity) {
  root.updateMatrixWorld(true);
  const matrices = {}, made = {};
  for (const [name, { bone: own, from = own, to = from, share = 0, axis = 'figure', landmark }] of Object.entries(contract.sockets)) {
    const bone = carrier(bones, name, own);
    const start = worldPoint(bones[from]), end = worldPoint(bones[to]), up = Y.clone(), front = Z.clone();
    let place = start.clone().lerp(end, share);
    if (landmark) {
      const point = meta.landmarks?.[landmark];
      if (!point) continue;
      place = new Vector3().fromArray(point.position);
      for (const [target, offset] of Object.entries(point.offsets)) {
        if (identity[target]) place.addScaledVector(new Vector3().fromArray(offset), identity[target]);
      }
    }
    if (axis === 'limb') {
      up.subVectors(end, start).normalize();
      front.addScaledVector(up, -front.dot(up)).normalize();
    }
    const world = new Matrix4().makeBasis(up.clone().cross(front), up, front).setPosition(place);
    matrices[name] = bones[bone].matrixWorld.clone().invert().multiply(world);
  }
  return function socket(name) {
    if (made[name]) return made[name];
    if (!Object.hasOwn(contract.sockets, name)) throw new RangeError('Unknown socket ' + name);
    if (!matrices[name]) throw new RangeError('This base has no landmark for socket ' + name);
    const object = made[name] = new Object3D();
    object.name = 'socket_' + name;
    matrices[name].decompose(object.position, object.quaternion, object.scale);
    bones[carrier(bones, name, contract.sockets[name].bone)].add(object);
    object.updateMatrixWorld(true);
    return object;
  };
}
