import { BufferAttribute, MathUtils, Vector3 } from 'three';
import { plain } from '../geometry.mjs';

const { smoothstep } = MathUtils;

// The shoulder cap can follow the blade. Farther down the humerus, all
// the weights that carry its shaft should swing on the humeral axis.
export function armShaftWeights({ skinIndex, skinWeight }, { bones, boneInverses }, points) {
  const carry = bones.map(({ name }) => /^(?:upperarm|upperarm_twist_0[12])_([lr])$/.exec(name)?.[1]);
  const blade = bones.map(({ name }) => /^(?:spine_\d+|clavicle_[lr]|scapula_[lr]|upperarm_half_[lr])$/.test(name));
  const at = name => {
    const i = bones.findIndex(b => b.name === name);
    return new Vector3().setFromMatrixPosition(boneInverses[i].clone().invert());
  };
  const axes = Object.fromEntries(['l', 'r'].map(side => {
    const start = at('upperarm_' + side), axis = at('lowerarm_' + side).sub(start);
    const across = axis.x, forward = axis.z;
    axis.divideScalar(axis.lengthSq());
    return [side, { start, axis, across, forward }];
  }));
  const p = new Vector3();
  let result;
  for (let i = 0; i < skinIndex.count; i++) {
    p.fromArray(points, 3 * i);
    const side = p.x < 0 ? 'r' : 'l', { start, axis, across, forward } = axes[side];
    p.sub(start);
    const along = p.dot(axis);
    // The inside of the upper arm continues into the axilla. Preserve its
    // support from the trunk, and carry the free contour with the shaft.
    const outside = (side === 'l' ? 1 : -1) * (p.x - along * across);
    const back = along * forward - p.z;
    const lateral = smoothstep(along, .20, .52) * smoothstep(outside, -.007, .034);
    // At the back of the cap the blade releases into the triceps sooner.
    // Carry that contour on the humerus before the axial helpers turn it.
    const posterior = smoothstep(along, .11, .33) * smoothstep(back, .024, .049) * smoothstep(outside, -.013, .002);
    const t = Math.max(lateral, posterior);
    if (!t) continue;
    let arm = 0, cap = 0;
    for (let j = 0; j < 4; j++) {
      const joint = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
      if (carry[joint] === side) arm += w;
      else if (blade[joint]) cap += w;
    }
    const give = t * smoothstep(arm, .40, .72);
    if (!give || !cap) continue;
    result ??= new BufferAttribute(new Float32Array(plain(skinWeight)), 4);
    const gain = 1 + cap * give / arm;
    for (let j = 0; j < 4; j++) {
      const joint = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
      if (carry[joint] === side) result.setComponent(i, j, w * gain);
      else if (blade[joint]) result.setComponent(i, j, w * (1 - give));
    }
  }
  return result;
}
