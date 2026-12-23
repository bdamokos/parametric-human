// Measure the skin currently on screen, independently of the angles and
// contact estimates cached by the planner. Include the palm and free fingers.
import { Quaternion, Vector3 } from 'three';
import { DIGITS } from '../../src/shared/hand-model.mjs';
import { handSkin } from '../../src/solvers/hand-contact.mjs';
import { partDistance } from '../../src/solvers/part-distance.mjs';

export function objectContact(human, side, parts, frame) {
  human.root.updateMatrixWorld(true);
  const { mesh, sources, region } = handSkin(human.skeleton, side);
  const v = new Vector3(), xyz = [], labels = [...DIGITS, 'palm'];
  return Object.fromEntries(parts.map(part => {
    const pose = part.fixed ? frame.fixed : frame.moving;
    const origin = new Vector3().fromArray(pose.position);
    const inverse = new Quaternion().fromArray(pose.rotation).invert();
    const distance = partDistance([part]);
    const nearest = labels.map(() => Infinity);
    for (let i = 0; i < sources.length; i++) {
      mesh.getVertexPosition(sources[i], v).applyMatrix4(mesh.matrixWorld).sub(origin).applyQuaternion(inverse);
      const { gap } = distance(v.toArray(xyz));
      nearest[region[i]] = Math.min(nearest[region[i]], gap);
    }
    return [part.id, Object.fromEntries(labels.map((label, i) => [label, nearest[i]]))];
  }));
}
