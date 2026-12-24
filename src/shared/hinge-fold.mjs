import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';

// The flesh behind a hinge joint such as the knee. Two fold joints carry it, one
// on each limb. They ride on their limb until the two sides touch. From there on
// they turn towards the plane that halves the bend, and the sides press flat
// against each other. What they lose there pushes the half-turn joint out of the bend,
// and with it the front of the hinge. The fold joints rest in the skin, so their
// place tells how much flesh there is, and they turn about the hinge.
// `straight` marks a joint that rests bent: its contact counts from the straight
// limb. Its half-turn joint comes out over the first `out` degrees past the
// resting pose, as the point of an elbow does. `rolls` marks a lower limb that also turns about itself, which the
// joints of the fold leave out.
const { smoothstep } = MathUtils;
const { bones: parents, helpers, folds } = contract.skeleton, cache = new WeakMap();
const Y = new Vector3(0, 1, 0), DEG = Math.PI / 180;
const beside = (p, axis) => p.clone().addScaledVector(axis, -p.dot(axis)).length();

// Flesh behind a joint over the length of the lower limb, from resting places.
export function fleshBehind({ start, joint, end, above, below }) {
  const [up, down, a, b] = [start, end, above, below].map(p => p.clone().sub(joint)), length = down.length();
  return (beside(a, up.normalize()) + beside(b, down.normalize())) / length;
}

// How far the flesh has gone over to the half turn: 0 on its limb, 1 at the half
// turn. `bend` is in radians from the resting pose.
export function foldShare(kind, flesh, bend) {
  const { depth, onset, slope, range: [low, high], width, ease } = folds[kind];
  const x = Math.max(0, (bend / DEG - Math.min(high, Math.max(low, onset - slope * (flesh - depth)))) / width);
  return x * x / (x + ease);
}

// The folds of a rig by the joint they follow. A rig without fold joints has none.
function foldsOf(skeleton) {
  if (cache.has(skeleton)) return cache.get(skeleton);
  const found = new Map(), at = new Map(skeleton.bones.map((b, i) => [b.name, i]));
  const bind = name => skeleton.boneInverses[at.get(name)].clone().invert(), place = name => new Vector3().setFromMatrixPosition(bind(name));
  const local = name => {
    const p = new Vector3(), q = new Quaternion();
    bind(skeleton.bones[at.get(name)].parent.name).invert().multiply(bind(name)).decompose(p, q, new Vector3());
    return { p, q: q.normalize() };
  };
  for (const [above, { parent, follows, fold }] of Object.entries(helpers)) {
    if (!fold || parent === follows || !at.has(above)) continue;
    const below = Object.keys(helpers).find(name => helpers[name].fold && helpers[name].parent === follows), end = Object.keys(parents).find(name => parents[name] === follows);
    if (!at.has(below)) continue;
    const limb = local(follows), upper = local(above), half = Object.keys(helpers).find(name => helpers[name].follows === follows && helpers[name].share);
    found.set(follows, { kind: fold, half: at.has(half) && { bone: skeleton.bones[at.get(half)], q: local(half).q }, length: local(end).p.length(), from: Y.clone().applyQuaternion(limb.q), straight: local(follows).p.normalize(), rest: limb.q, above: { bone: skeleton.bones[at.get(above)], p: upper.p.sub(limb.p), q: upper.q }, below: { bone: skeleton.bones[at.get(below)], ...local(below) },
      flesh: fleshBehind({ start: place(parent), joint: place(follows), end: place(end), above: place(above), below: place(below) }) });
  }
  cache.set(skeleton, found);
  return found;
}

const axis = new Vector3(), to = new Vector3(), out = new Vector3(), turn = new Quaternion(), back = new Quaternion(), swing = new Quaternion();

// The way out of the bend, as long as the half-turn joint moves. `from` and `to`
// are the directions of the lower limb at rest and now.
export const pushOut = (kind, share, length, from, to, out = new Vector3()) => out.subVectors(from, to).setLength(folds[kind].push * share * length);

// Set the fold joints that follow this limb, after the limb has turned. Where
// the limb rolls, this sets the turn of the half-turn joint as well.
export function turnFolds(skeleton, limb) {
  const fold = foldsOf(skeleton).get(limb.name);
  if (!fold) return;
  const { kind, from, straight, rest, above, below, flesh, half, length } = fold, bend = from.angleTo(to.copy(Y).applyQuaternion(limb.quaternion));
  axis.crossVectors(from, to);
  const rule = folds[kind], flex = rule.straight ? straight.angleTo(to) : bend, share = foldShare(kind, flesh, flex), angle = share * bend / 2;
  const push = rule.out ? smoothstep(flex - straight.angleTo(from), 0, rule.out * DEG) * (1 + rule.swell / rule.push * (flesh - rule.depth)) : share;
  axis.normalize();
  if (half) half.bone.position.copy(limb.position);
  if (half && push) half.bone.position.add(pushOut(kind, push, length, from, to, out));
  above.bone.quaternion.copy(turn.setFromAxisAngle(axis, angle)).multiply(above.q);
  above.bone.position.copy(above.p).applyQuaternion(turn).add(limb.position);
  axis.applyQuaternion(back.copy(limb.quaternion).invert());
  turn.setFromAxisAngle(axis, -angle);
  if (rule.rolls) {
    swing.setFromUnitVectors(from, to);
    if (half) half.bone.quaternion.identity().slerp(swing, .5).multiply(half.q);
    turn.multiply(back).multiply(swing).multiply(rest);
  }
  below.bone.quaternion.copy(turn).multiply(below.q);
  below.bone.position.copy(below.p).applyQuaternion(turn);
}
