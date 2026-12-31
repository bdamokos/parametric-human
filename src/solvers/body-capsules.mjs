// The body of a posed figure as capsules round its skin, to measure clearance.
import { Matrix4, Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';
import { fittedPoints } from '../shared/hand-contact.mjs';
import { coverOf } from '../shared/own-geometry.mjs';

const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
// Each part with the joint it follows and the one it points to. Trunk and
// pelvis are wider than they are deep, so their capsules lie sideways.
const PARTS = [['pelvis', 'pelvis'], ['waist', 'spine_01'], ['chest', 'spine_03'], ['neck', 'neck_01', 'head'], ['head', 'head']];
const PAIRS = [['shoulder', 'clavicle', 'upperarm'], ['upper_arm', 'upperarm', 'lowerarm'], ['forearm', 'lowerarm', 'hand'], ['hand', 'hand', 'middle_01'],
  ...FINGERS.flatMap(f => [1, 2, 3].map(i => [`${f}_${i}`, `${f}_0${i}`, i < 3 ? `${f}_0${i + 1}` : null])), ['thigh', 'thigh', 'calf'], ['shin', 'calf', 'foot'], ['foot', 'foot', 'ball']];
const cache = new WeakMap();

function fit(human) {
  const { skeleton } = human, mesh = contactSurfaces.get(skeleton)?.find(m => m.material.name === 'Human_skin');
  if (!mesh) throw RangeError('This figure has no skin to measure');
  const { skinIndex, skinWeight } = coverOf(mesh.geometry), points = fittedPoints(mesh), number = new Map(skeleton.bones.map((b, i) => [b.name, i]));
  const parts = [...PARTS.map(([part, joint, to]) => ({ part, side: null, joint, to })), ...[['left', '_l'], ['right', '_r']].flatMap(([side, s]) => PAIRS.map(([part, joint, to]) => ({ part, side, joint: joint + s, to: to && to + s })))].filter(p => number.has(p.joint));
  const own = new Map(parts.map(p => [p.joint, p])), of = skeleton.bones.map(bone => { let b = bone; while (b && !own.has(b.name)) b = b.parent; return b ? own.get(b.name) : null; });
  const toBone = parts.map(p => new Matrix4().multiplyMatrices(skeleton.boneInverses[number.get(p.joint)], mesh.bindMatrix)), held = new Map(parts.map((p, i) => [p, { matrix: toBone[i], points: [] }]));
  for (let i = 0; i < skinIndex.count; i++) {
    let most = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
    const part = of[skinIndex.getComponent(i, most)];
    if (part) { const own = held.get(part); own.points.push(new Vector3().fromArray(points, 3 * i).applyMatrix4(own.matrix)); }
  }
  return parts.flatMap(({ part, side, joint, to }) => {
    const { matrix, points } = held.get(own.get(joint));
    if (points.length < 4) return [];
    const at = i => new Vector3().setFromMatrixPosition(new Matrix4().copy(skeleton.boneInverses[i]).invert()).applyMatrix4(skeleton.boneInverses[number.get(joint)]), limb = to && number.has(to);
    // Along the limb, along the last bone of a finger, or from side to side.
    const line = limb ? at(number.get(to)) : part === 'head' ? new Vector3(0, 1, 0).transformDirection(matrix) : side ? at(number.get(joint.replace('_03', '_02'))).negate() : new Vector3(1, 0, 0).transformDirection(matrix);
    line.normalize();
    const low = points.map(p => p.dot(line)), ends = [Math.min(...low), Math.max(...low)], middle = new Vector3();
    // The middle of the cross-section: move towards the furthest point.
    const off = points.map((p, i) => p.clone().addScaledVector(line, -low[i]));
    off.forEach(p => middle.addScaledVector(p, 1 / off.length));
    for (let n = 1; n <= 200; n++) { let far = off[0]; for (const p of off) if (p.distanceToSquared(middle) > far.distanceToSquared(middle)) far = p; middle.addScaledVector(far.clone().sub(middle), 1 / (n + 1)); }
    const radius = Math.max(...off.map(p => p.distanceTo(middle)));
    // Round ends: as short as the skin allows.
    let [a, b] = [Infinity, -Infinity];
    off.forEach((p, i) => { const deep = Math.sqrt(Math.max(0, radius ** 2 - p.distanceToSquared(middle))); a = Math.min(a, low[i] + deep); b = Math.max(b, low[i] - deep); });
    if (a > b) a = b = (ends[0] + ends[1]) / 2;
    return [{ part, side, bone: skeleton.bones[number.get(joint)], radius, a: middle.clone().addScaledVector(line, a), b: middle.clone().addScaledVector(line, b) }];
  });
}

// Capsules { part, side, a, b, radius } in the world for the pose the figure is
// in, fitted once to its own skin. Clothes come on top.
export function bodyCapsules(human) {
  let list = cache.get(human);
  if (!list) cache.set(human, list = fit(human));
  human.root.updateMatrixWorld(true);
  return list.map(({ part, side, bone, radius, a, b }) => ({ part, side, a: a.clone().applyMatrix4(bone.matrixWorld).toArray(), b: b.clone().applyMatrix4(bone.matrixWorld).toArray(), radius: radius * bone.matrixWorld.getMaxScaleOnAxis() }));
}
