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
  const hinges = side => ['upperarm_twist_01_', 'upperarm_twist_02_', 'upperarm_']
    .map(name => bones.findIndex(b => b.name === name + side));
  const axes = Object.fromEntries(['l', 'r'].map(side => {
    const start = at('upperarm_' + side), axis = at('lowerarm_' + side).sub(start);
    const across = axis.x, forward = axis.z;
    axis.divideScalar(axis.lengthSq());
    return [side, { start, axis, across, forward, twist: hinges(side) }];
  }));
  const p = new Vector3();
  let result, joints;
  for (let i = 0; i < skinIndex.count; i++) {
    p.fromArray(points, 3 * i);
    const side = p.x < 0 ? 'r' : 'l', { start, axis, across, forward, twist } = axes[side];
    p.sub(start);
    const along = p.dot(axis);
    // The inside of the upper arm continues into the axilla. Preserve its
    // support from the trunk, and carry the free contour with the shaft.
    const outside = (side === 'l' ? 1 : -1) * (p.x - along * across);
    const back = along * forward - p.z;
    const lateral = smoothstep(along, .20, .52) * smoothstep(outside, -.007, .034);
    // At the back of the cap the blade releases into the triceps sooner.
    // Carry that contour on the humerus before the axial helpers turn it.
    const posterior = smoothstep(along, .01, .235) * smoothstep(back, .030, .047) * smoothstep(outside, -.039, -.009);
    const t = Math.max(lateral, posterior);
    if (!t) continue;
    let arm = 0, cap = 0;
    for (let j = 0; j < 4; j++) {
      const joint = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
      if (carry[joint] === side) arm += w;
      else if (blade[joint]) cap += w;
    }
    const give = Math.max(lateral * smoothstep(arm, .40, .72), posterior * smoothstep(arm, .20, .52));
    // Use the same roll along each cross-section of the free shaft.
    // The blend fades through the elbow into its existing hinge weights.
    const flow = t * smoothstep(arm, .20, .58)
      * (1 - smoothstep(along, .78, 1.02));
    if (!flow && (!give || !cap)) continue;
    result ??= new BufferAttribute(new Float32Array(plain(skinWeight)), 4);
    const gain = 1 + cap * give / arm, weights = new Map();
    for (let j = 0; j < 4; j++) {
      const joint = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
      if (!w) continue;
      const weight = carry[joint] === side ? w * gain * (1 - flow) : blade[joint] ? w * (1 - give) : w;
      weights.set(joint, (weights.get(joint) ?? 0) + weight);
    }
    const turn = smoothstep(along, .14, .69), release = smoothstep(along, .48, .95);
    const roll = (arm + cap * give) * flow;
    weights.set(twist[0], (weights.get(twist[0]) ?? 0) + roll * (1 - turn));
    weights.set(twist[1], (weights.get(twist[1]) ?? 0) + roll * turn * (1 - release));
    weights.set(twist[2], (weights.get(twist[2]) ?? 0) + roll * turn * release);
    const kept = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = kept.reduce((total, [, weight]) => total + weight, 0);
    joints ??= new BufferAttribute(new Uint16Array(plain(skinIndex)), 4);
    for (let j = 0; j < 4; j++) {
      const [joint, weight] = kept[j] ?? [0, 0];
      joints.setComponent(i, j, joint);
      result.setComponent(i, j, weight / sum);
    }
  }
  return result && { joints, weights: result };
}
