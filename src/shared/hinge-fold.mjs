import { MathUtils, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';

// The flesh in the crook of an elbow. Two fold joints carry it, one on each
// limb. They ride on their limb until the two sides touch. From there on they
// turn towards the plane that halves the bend, and the sides press flat against
// each other. The half-turn joint comes out of the bend over the first `out`
// degrees past the resting pose, as the point of an elbow does. The fold joints
// rest in the skin, so their place tells how much flesh there is, and they turn
// about the elbow. The forearm also turns about itself, which these joints leave out.
const { smoothstep } = MathUtils;
const { folds: rule } = contract.skeleton, cache = new WeakMap();
const Y = new Vector3(0, 1, 0), DEG = Math.PI / 180;
const beside = (p, axis) => p.clone().addScaledVector(axis, -p.dot(axis)).length();

// How far the flesh has gone over to the half turn: 0 on its limb, 1 at the half
// turn. `flesh` is its depth over the length of the forearm, `bend` is in
// radians from the straight arm.
export function foldShare(flesh, bend) {
  const { depth, onset, slope, range: [low, high], width, ease } = rule;
  const x = Math.max(0, (bend / DEG - Math.min(high, Math.max(low, onset - slope * (flesh - depth)))) / width);
  return x * x / (x + ease);
}

// The folds of a rig by its forearms. A rig without fold joints has none.
function foldsOf(skeleton) {
  if (cache.has(skeleton)) return cache.get(skeleton);
  const found = new Map(), at = new Map(skeleton.bones.map((b, i) => [b.name, i]));
  const bind = name => skeleton.boneInverses[at.get(name)].clone().invert(), place = name => new Vector3().setFromMatrixPosition(bind(name));
  const local = name => {
    const bone = skeleton.bones[at.get(name)], p = new Vector3(), q = new Quaternion();
    bind(bone.parent.name).invert().multiply(bind(name)).decompose(p, q, new Vector3());
    return { bone, p, q: q.normalize() };
  };
  for (const s of ['l', 'r']) {
    if (!at.has('upperarm_fold_' + s)) continue;
    const limb = local('lowerarm_' + s), above = local('upperarm_fold_' + s), below = local('lowerarm_fold_' + s);
    const joint = place('lowerarm_' + s), up = place('upperarm_' + s).sub(joint).normalize(), down = place('hand_' + s).sub(joint), length = down.length();
    const flesh = (beside(place('upperarm_fold_' + s).sub(joint), up) + beside(place('lowerarm_fold_' + s).sub(joint), down.normalize())) / length;
    above.p.sub(limb.p);
    found.set('lowerarm_' + s, { above, below, half: local('lowerarm_half_' + s), length, flesh, rest: limb.q, from: Y.clone().applyQuaternion(limb.q), straight: limb.p.clone().normalize() });
  }
  cache.set(skeleton, found);
  return found;
}

const axis = new Vector3(), to = new Vector3(), out = new Vector3(), turn = new Quaternion(), back = new Quaternion(), swing = new Quaternion();

// Set the joints that carry the flesh of an elbow, after its forearm has turned.
// Any other limb has none.
export function turnFolds(skeleton, limb) {
  const fold = foldsOf(skeleton).get(limb.name);
  if (!fold) return;
  const { from, straight, rest, above, below, half, flesh, length } = fold, bend = from.angleTo(to.copy(Y).applyQuaternion(limb.quaternion));
  const flex = straight.angleTo(to), angle = foldShare(flesh, flex) * bend / 2;
  const push = smoothstep(flex - straight.angleTo(from), 0, rule.out * DEG) * (rule.push + rule.swell * (flesh - rule.depth));
  axis.crossVectors(from, to).normalize();
  half.bone.position.copy(limb.position);
  if (push) half.bone.position.add(out.subVectors(from, to).setLength(push * length));
  above.bone.quaternion.copy(turn.setFromAxisAngle(axis, angle)).multiply(above.q);
  above.bone.position.copy(above.p).applyQuaternion(turn).add(limb.position);
  axis.applyQuaternion(back.copy(limb.quaternion).invert());
  swing.setFromUnitVectors(from, to);
  half.bone.quaternion.identity().slerp(swing, .5).multiply(half.q);
  turn.setFromAxisAngle(axis, -angle).multiply(back).multiply(swing).multiply(rest);
  below.bone.quaternion.copy(turn).multiply(below.q);
  below.bone.position.copy(below.p).applyQuaternion(turn);
}
