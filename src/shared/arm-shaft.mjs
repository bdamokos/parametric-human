import { BufferAttribute, MathUtils, Vector3 } from 'three';
import { plain } from '../geometry.mjs';

const { smoothstep } = MathUtils;

// Follow the same axial progression on the skin and on long sleeves.
export function shaftRoll(station) {
  const turn = smoothstep(station, .14, .69);
  const distal = turn * smoothstep(station, .48, .95);
  return [1 - turn, turn - distal, distal];
}

// The shoulder cap can follow the blade. Farther down the humerus, all
// the weights that carry its shaft should swing on the humeral axis.
export function armShaftWeights({ skinIndex, skinWeight }, { bones, boneInverses }, points, rounded = true) {
  const index = new Map(bones.map(({ name }, i) => [name, i]));
  const carry = bones.map(({ name }) => /^(?:upperarm|upperarm_twist_0[12])_([lr])$/.exec(name)?.[1]);
  const blade = bones.map(({ name }) => /^(?:spine_\d+|clavicle_[lr]|scapula_[lr]|upperarm_half_[lr])$/.test(name));
  const at = name => new Vector3().setFromMatrixPosition(boneInverses[index.get(name)].clone().invert());
  const hinges = side => ['upperarm_twist_01_', 'upperarm_twist_02_', 'upperarm_']
    .map(name => index.get(name + side) ?? index.get('upperarm_' + side));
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
    const posterior = rounded
      ? smoothstep(along, .01, .235) * smoothstep(back, .030, .047) * smoothstep(outside, -.039, -.009)
      : smoothstep(along, .11, .33) * smoothstep(back, .024, .049) * smoothstep(outside, -.013, .002);
    const shaft = rounded ? .24 * smoothstep(along, .26, .56) : 0;
    if (!lateral && !posterior && !shaft) continue;
    let arm = 0, cap = 0;
    for (let j = 0; j < 4; j++) {
      const joint = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
      if (carry[joint] === side) arm += w;
      else if (blade[joint]) cap += w;
    }
    // Past the cap, the inside and outside of the same ring swing together.
    // A soft axillary attachment stays on the trunk where the arm share ends.
    const wrap = shaft * smoothstep(arm, .62, .90);
    const give = rounded ? Math.max(lateral * smoothstep(arm, .40, .72), posterior * smoothstep(arm, .20, .52), wrap)
      : Math.max(lateral, posterior) * smoothstep(arm, .40, .72);
    // Use the same roll along each cross-section of the free shaft.
    // The blend fades through the elbow into its existing hinge weights.
    const flow = rounded ? Math.max(Math.max(lateral, posterior) * smoothstep(arm, .20, .58), wrap)
      * (1 - smoothstep(along, .78, 1.02)) : 0;
    if (!flow && (!give || !cap)) continue;
    result ??= new BufferAttribute(new Float32Array(plain(skinWeight)), 4);
    const gain = 1 + cap * give / arm;
    if (!rounded) {
      for (let j = 0; j < 4; j++) {
        const joint = skinIndex.getComponent(i, j), weight = skinWeight.getComponent(i, j);
        if (carry[joint] === side) result.setComponent(i, j, weight * gain);
        else if (blade[joint]) result.setComponent(i, j, weight * (1 - give));
      }
      continue;
    }
    const weights = new Map();
    for (let j = 0; j < 4; j++) {
      const joint = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
      if (!w) continue;
      const weight = carry[joint] === side ? w * gain * (1 - flow) : blade[joint] ? w * (1 - give) : w;
      weights.set(joint, (weights.get(joint) ?? 0) + weight);
    }
    const roll = (arm + cap * give) * flow;
    for (const [k, share] of shaftRoll(along).entries()) {
      const joint = twist[k];
      weights.set(joint, (weights.get(joint) ?? 0) + roll * share);
    }
    const kept = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = kept.reduce((total, [, weight]) => total + weight, 0);
    joints ??= new BufferAttribute(new Uint16Array(plain(skinIndex)), 4);
    for (let j = 0; j < 4; j++) {
      const [joint, weight] = kept[j] ?? [0, 0];
      joints.setComponent(i, j, joint);
      result.setComponent(i, j, weight / sum);
    }
  }
  return result && { joints: joints ?? skinIndex, weights: result };
}

// Keep the ordinary shoulder packet at rest, and add shaft support only
// as a raised arm rolls. Each vertex uses the same four slots throughout
// the blend, so a change of dominant joint cannot make it jump.
export function movingArmShaft(attributes, skeleton, points) {
  const { skinIndex, skinWeight } = attributes;
  const base = armShaftWeights(attributes, skeleton, points, false) ?? { joints: skinIndex, weights: skinWeight };
  const round = armShaftWeights(attributes, skeleton, points);
  if (!round) return;
  const joints = new BufferAttribute(new Uint16Array(plain(base.joints)), 4);
  const weights = new BufferAttribute(new Float32Array(plain(base.weights)), 4);
  const edits = { l: [], r: [] }, worn = { l: 0, r: 0 };
  const rolls = side => ['upperarm_twist_01_', 'upperarm_twist_02_', 'upperarm_']
    .map(name => skeleton.bones.findIndex(b => b.name === name + side));
  const arms = { l: rolls('l'), r: rolls('r') };
  const packet = (i, { joints, weights }) => {
    const by = new Map();
    for (let j = 0; j < 4; j++) {
      const joint = joints.getComponent(i, j), weight = weights.getComponent(i, j);
      if (weight) by.set(joint, (by.get(joint) ?? 0) + weight);
    }
    return by;
  };
  for (let i = 0; i < skinIndex.count; i++) {
    const mark = 4 * i;
    if ([0, 1, 2, 3].every(j => joints.array[mark + j] === round.joints.getComponent(i, j)
      && Math.abs(weights.array[mark + j] - round.weights.getComponent(i, j)) < 1e-5)) continue;
    const side = points[3 * i] < 0 ? 'r' : 'l', hinges = arms[side];
    const before = packet(i, base), after = packet(i, round);
    // Of more than four joints, keep those that matter most to either end.
    const most = joint => Math.max(before.get(joint) ?? 0, after.get(joint) ?? 0);
    const palette = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => most(b) - most(a)).slice(0, 4);
    for (const [joint, weight] of after) if (!palette.includes(joint)) {
      const step = hinges.indexOf(joint), close = palette.filter(k => hinges.includes(k));
      const use = close.length && step >= 0
        ? close.reduce((a, b) => Math.abs(hinges.indexOf(a) - step) <= Math.abs(hinges.indexOf(b) - step) ? a : b)
        : palette[0];
      after.set(use, (after.get(use) ?? 0) + weight);
    }
    const a = palette.map(j => before.get(j) ?? 0), b = palette.map(j => after.get(j) ?? 0);
    const held = a.reduce((sum, w) => sum + w, 0);
    a.forEach((w, j) => { a[j] = w / held; });
    if (b.every((w, j) => Math.abs(w - a[j]) < 1e-5)) continue;
    edits[side].push({ mark, palette, a, b });
    // The resting arm wears the same blend before and after a reach.
    for (let j = 0; j < 4; j++) {
      joints.array[mark + j] = palette[j] ?? 0;
      weights.array[mark + j] = a[j] ?? 0;
    }
  }
  return { joints, weights, update(side, share) {
    if (worn[side] === share || !edits[side].length) return;
    worn[side] = share;
    for (const { mark, palette, a, b } of edits[side]) for (let j = 0; j < 4; j++) {
      joints.array[mark + j] = palette[j] ?? 0;
      weights.array[mark + j] = j < palette.length ? MathUtils.lerp(a[j], b[j], share) : 0;
    }
    joints.needsUpdate = weights.needsUpdate = true;
  } };
}
