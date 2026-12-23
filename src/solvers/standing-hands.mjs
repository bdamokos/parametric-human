// What people do with their hands while they stand about. Each use is planned
// once on the dressed figure, from the hang to where the hands stay, and kept
// as joint controls relative to the chest. Playback is a look-up.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { createBodyEnvelope } from '../shared/body-envelope.mjs';
import { handModel, namedAngles } from '../shared/hand-model.mjs';
import { restingHand } from '../shared/hand-contact.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { planArmMotion } from './arm-motion.mjs';
import { planWrap, preparedWrap } from './handshapes.mjs';
import { rotation as turn, X } from './locomotion-rig.mjs';
import { blend } from './standing.mjs';

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const degrees = 180 / Math.PI, v = (...a) => new Vector3(...a), DOWN = v(0, -1, 0);
const worldPoint = object => object.getWorldPosition(v()), worldRotation = object => object.getWorldQuaternion(new Quaternion());
const ease = x => { const u = Math.min(1, Math.max(0, x)); return u * u * u * (10 + u * (6 * u - 15)); };

// Reads the arms of a posed skeleton as the controls of the pose bridge.
export function createArmReader(skeleton) {
  const bone = name => skeleton.getBoneByName(name), rest = {}, girdle = shoulderGirdle(skeleton);
  skeleton.bones.forEach((b, i) => {
    const p = v(), q = new Quaternion();
    skeleton.boneInverses[i].clone().invert().decompose(p, q, v());
    rest[b.name] = { p, q };
  });
  const hung = (from, to) => new Quaternion().setFromUnitVectors(rest[to].p.clone().sub(rest[from].p).normalize(), DOWN).multiply(rest[from].q).invert();
  const ends = Object.fromEntries(['l', 'r'].map(s => [s, { upper: hung('upperarm_' + s, 'lowerarm_' + s), lower: hung('lowerarm_' + s, 'hand_' + s), hand: hung('hand_' + s, 'middle_01_' + s) }]));
  const angles = (q, sign) => {
    const { x, y, z } = new Euler().setFromQuaternion(q, 'ZXY');
    return { raise: -x * degrees, abduct: z * degrees * sign, twist: y * degrees * sign };
  };
  // What the shoulder does beyond the rhythm of an arm like this, when it
  // stretches after the hand: lift and protraction that put it where it is.
  function collar(s, arm) {
    const joints = ['clavicle_', 'scapula_'].map(name => bone(name + s)), now = joints.map(b => b.quaternion.clone()), { lift = 0, protract = 0, ...controls } = girdle.controls[s];
    const place = (up, ahead) => {
      girdle.set(s, girdle.rhythm(s, arm, { ...controls, lift: lift + up, protract: protract + ahead }));
      return worldPoint(bone('upperarm_' + s));
    };
    const goal = worldPoint(bone('upperarm_' + s)), found = [0, 0];
    for (let pass = 0; pass < 3; pass++) {
      const from = place(...found), off = goal.clone().sub(from), a = place(found[0] + 1, found[1]).sub(from), b = place(found[0], found[1] + 1).sub(from);
      const aa = a.lengthSq(), ab = a.dot(b), bb = b.lengthSq(), det = aa * bb - ab * ab + 1e-12;
      found[0] = clamp(found[0] + (bb * a.dot(off) - ab * b.dot(off)) / det, -20, 20);
      found[1] = clamp(found[1] + (aa * b.dot(off) - ab * a.dot(off)) / det, -20, 20);
    }
    joints.forEach((b, i) => b.quaternion.copy(now[i]));
    joints[0].updateMatrixWorld(true);
    return { lift: found[0], protract: found[1] };
  }
  return s => {
    const sign = s === 'l' ? 1 : -1, chest = worldRotation(bone('spine_03')).multiply(rest.spine_03.q.clone().invert());
    const upper = worldRotation(bone('upperarm_' + s)).multiply(ends[s].upper), lower = worldRotation(bone('lowerarm_' + s)).multiply(ends[s].lower), hand = worldRotation(bone('hand_' + s)).multiply(ends[s].hand);
    const a = DOWN.clone().applyQuaternion(upper), b = DOWN.clone().applyQuaternion(lower), hinge = b.clone().cross(a), bend = hinge.length();
    // The elbow is a hinge. Turn the upper arm until its axis is that hinge.
    const x = bend > .05 ? hinge.divideScalar(bend) : X.clone().applyQuaternion(upper), y = a.clone().negate();
    x.addScaledVector(y, -x.dot(y)).normalize();
    const frame = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
    const flex = Math.atan2(b.clone().cross(a).dot(x), a.dot(b)), turned = chest.clone().invert().multiply(frame), shoulder = angles(turned, sign);
    const wrist = angles(frame.clone().multiply(turn(X, -flex)).invert().multiply(hand), sign);
    return { ['clavicle_' + s]: collar(s, turned), ['shoulder_' + s]: shoulder, ['elbow_' + s]: { flex: flex * degrees }, ['wrist_' + s]: { flex: wrist.raise, abduct: wrist.abduct, twist: wrist.twist } };
  };
}

// Where the hands go on a figure in its own directions: x left, y up, z ahead,
// in metres for legs of 0.86 m and scaled by `k`. The left hand is `under` and
// the right one `over`. `on` puts the right hand on a joint of the left arm.
const lie = (position, palmNormal, fingerDir, more) => ({ position: v(...position), palmNormal: v(...palmNormal).normalize(), fingerDir: v(...fingerDir).normalize(), contact: 1, ...more });
const mirror = ({ position, palmNormal, fingerDir, ...rest }) => ({ ...rest, position: position.clone().setX(-position.x), palmNormal: palmNormal.clone().setX(-palmNormal.x), fingerDir: fingerDir.clone().setX(-fingerDir.x) });
// A hand round a forearm or an upper arm that runs along `line`: the palm
// comes from `side` and the fingers go round towards `round`.
function round(centre, line, side, to, { thick, reach }) {
  const along = line.clone().normalize(), palmNormal = side.clone().negate().addScaledVector(along, side.dot(along)).normalize();
  const fingerDir = along.clone().cross(palmNormal);
  if (fingerDir.dot(to) < 0) fingerDir.negate();
  return { position: centre.clone().addScaledVector(palmNormal, -thick).addScaledVector(fingerDir, -reach), palmNormal, fingerDir, contact: 1 };
}
export const HAND_USES = {
  // One hand lies in front of the lap, the other rests on its back.
  clasp: {
    flat: true,
    under: ({ hip, k }) => lie([.07 * k, hip.y + .01 * k, hip.z + .17 * k], [-.1, -.1, -1], [-.75, -.65, .1]),
    over: ({ k }, { hand, palm, fingers }) => ({ on: 'hand', ...mirror({ position: hand, palmNormal: palm, fingerDir: fingers }), position: hand.clone().setX(-hand.x - .02 * k).addScaledVector(palm, -.034 * k), contact: 1 }),
  },
  // The right hand holds the left wrist in front of the lap.
  wrist: {
    flat: true,
    under: ({ hip, k }) => lie([.045 * k, hip.y + .0 * k, hip.z + .185 * k], [-.35, -.1, -1], [-.45, -.9, .12]),
    over: ({ k }, { hand, elbow }) => ({ on: 'hand', ...round(hand.clone().lerp(elbow, .06), hand.clone().sub(elbow), v(-.25, .1, 1), v(1, -.2, 0), { thick: .046 * k, reach: .075 * k }) }),
    grip: .029,
  },
  // The same behind the back.
  behind: {
    under: ({ hip, k }) => lie([.06 * k, hip.y + .03 * k, hip.z - .17 * k], [.1, 0, -1], [-.8, -.55, 0]),
    over: ({ k }, { hand, elbow }) => ({ on: 'hand', ...round(hand.clone().lerp(elbow, .06), hand.clone().sub(elbow), v(-.1, -.1, -1), v(1, -.3, 0), { thick: .046 * k, reach: .075 * k }) }),
    grip: .029,
  },
  crossed: {
    on: 'spine_03',
    flat: true,
    under: ({ chest, k }) => lie([-.05 * k, chest.y - .06 * k, chest.z + .17 * k], [.1, .1, -1], [-1, .1, -.3], { swivelBias: -.7 }),
    over: ({ k }, { hand, elbow }) => lie(hand.clone().lerp(elbow, .38).add(v(.02 * k, .035 * k, .09 * k)).toArray(), [-.3, -.1, -1], [1, .22, -.35], { swivelBias: -.7 }),
    grip: .06,
  },
  // The fingers in the front pocket of a pair of trousers, the thumb outside.
  pocket: {
    over: ({ hip, k }) => lie([-.185 * k, hip.y + .03 * k, hip.z + .045 * k], [.75, 0, -.65], [.12, -1, .12]),
  },
  // A hand on the strap of a bag, in front of the shoulder that carries it.
  strap: {
    on: 'spine_03',
    over: ({ strap, k }) => {
      // Near the armpit the forearm comes up steeply.
      const palm = v(.42, 0, -.9).normalize(), fingers = v(.68, .66, .32).lerp(v(.28, .92, .13), clamp((-strap.x / k - .06) / .08, 0, 1)).normalize();
      return lie(strap.clone().addScaledVector(palm, -.03 * k).addScaledVector(fingers, -.082 * k).toArray(), palm.toArray(), fingers.toArray());
    },
    grip: .02,
  },
  hip: {
    flat: true,
    over: ({ hip, k }) => lie([-.19 * k, hip.y + .1 * k, hip.z + .03 * k], [1, -.15, -.25], [.4, -.6, .7]),
  },
};

// Where a strap runs over the chest, or null. Negative x is the right side.
function strapOf({ skeleton, lod }, height, sided = false) {
  const p = v(), sum = v();
  let count = 0;
  for (const mesh of lod[0]) if (mesh.visible && /^Accessory_.*_strap$/.test(mesh.material.name) && mesh.skeleton === skeleton) {
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (Math.abs(p.y - height) > .015 || p.z < 0) continue;
      sum.add(p.setX(sided ? p.x : -Math.abs(p.x)));
      count++;
    }
  }
  return count ? sum.divideScalar(count) : null;
}
// The hand on the side of the strap. With a strap on each side, either will do.
export function strapSide(human) {
  human.setPose({ surfaceY: 0 });
  const height = worldPoint(human.bones.spine_03).y, { x } = strapOf(human, height + .1, true) ?? { x: 0 };
  return Math.abs(x) < .02 ? null : x > 0 ? 'left' : 'right';
}

// The same goal in the space of a joint.
function local({ position, palmNormal, fingerDir, ...rest }, bone, frame) {
  bone.updateWorldMatrix(true, false);
  const back = worldRotation(bone).invert();
  return { ...rest, frame, position: bone.worldToLocal(position.clone()), palmNormal: palmNormal.clone().applyQuaternion(back), fingerDir: fingerDir.clone().applyQuaternion(back) };
}

// Lay a hand on the body as it is, clothes and belly included: first turn the
// fingers along it, then bring the wrist to where the palm rests.
function envelope(skeleton) {
  const body = createBodyEnvelope(skeleton), outline = body.read([], 1, { legs: false }), n = v();
  return p => ({ gap: body.distance(outline, p, n), out: n.clone() });
}
function settle(from, flat, { position, palmNormal, fingerDir, ...rest }, k) {
  if (!flat) return { position, palmNormal, fingerDir, ...rest };
  position = position.clone(); palmNormal = palmNormal.clone(); fingerDir = fingerDir.clone();
  for (let pass = 0; pass < 4; pass++) {
    const wrist = from(position), tips = from(position.clone().addScaledVector(fingerDir, .15 * k));
    if (!Number.isFinite(wrist.gap + tips.gap)) break;
    const lean = clamp((tips.gap - .014 * k - wrist.gap + .035 * k) / (.15 * k), -.4, .4), axis = fingerDir.clone().cross(palmNormal).normalize();
    const turned = turn(axis, .8 * lean);
    palmNormal.applyQuaternion(turned);
    fingerDir.applyQuaternion(turned);
    position.addScaledVector(palmNormal, clamp(wrist.gap - .035 * k, -.06, .06) / Math.max(.5, -wrist.out.dot(palmNormal)));
  }
  return { position, palmNormal, fingerDir, ...rest };
}

// Plan a use. `pose(load)` poses the figure as it stands without it, with its
// weight from the right leg (-1) to the left (1). `side` is the hand that acts.
// Returns arm controls and finger angles from 0, hanging, to 1, and what the
// arms do so that the hands stay in place while the weight moves.
export function planHandUse(human, use, { side = 'right', pose, seconds = 1.5, scale = 1 } = {}) {
  const plan = HAND_USES[use];
  if (!plan) throw new RangeError(`Unknown use of the hands ${use}. Expected ${Object.keys(HAND_USES).join(', ')}`);
  const { skeleton } = human, flip = side === 'left' ? mirror : x => x, other = side === 'left' ? 'right' : 'left', o = other[0], s = side[0];
  const bone = name => skeleton.getBoneByName(name), read = createArmReader(skeleton);
  // Clothes take their time to pose, so go back to a pose instead of asking for
  // it twice. The shoulders go back to what that pose asked of them as well.
  const known = new Map(), joints = [...skeleton.bones], root = joints[0].parent, { controls } = shoulderGirdle(skeleton);
  for (let above = root; above; above = above.parent) joints.push(above);
  function posed(load) {
    const saved = known.get(load);
    if (saved) {
      joints.forEach((b, i) => { b.position.copy(saved.at[i].p); b.quaternion.copy(saved.at[i].q); });
      Object.assign(controls, saved.controls);
    } else {
      pose(load);
      known.set(load, { at: joints.map(b => ({ p: b.position.clone(), q: b.quaternion.clone() })), controls: { ...controls } });
    }
    root.updateWorldMatrix(true, true);
  }
  const start = () => posed(0);
  const sign = side === 'left' ? -1 : 1, point = name => { const p = worldPoint(bone(name)); return p.setX(sign * p.x); };
  start();
  const body = { chest: point('spine_03'), hip: point('thigh_l').lerp(point('thigh_r'), .5), k: scale };
  if (use === 'strap' && !(body.strap = strapOf(human, body.chest.y + .1 * scale))) throw new Error('No strap to hold in front of the shoulder');
  const outline = envelope(skeleton), under = plan.under && settle(outline, plan.flat, flip(plan.under(body)), scale);
  // Hands on the hips and the lap go with the hips, those on the chest with it.
  const seat = plan.on ?? 'pelvis', seated = goal => local(goal, bone(seat), seat);
  const goals = {};
  if (under) {
    goals[other] = seated(under);
    planArmMotion(skeleton, () => ({ [other]: goals[other] }), { to: .1, pose: start, spine: false }).solve(.1);
    bone('pelvis').updateWorldMatrix(true, true);
  }
  const arm = { shoulder: point('upperarm_' + o), elbow: point('lowerarm_' + o), hand: point('hand_' + o) };
  if (under) Object.assign(arm, { palm: flip(under).palmNormal, fingers: flip(under).fingerDir });
  const { on, ...over } = plan.over(body, arm), goal = under ? flip(over) : settle(outline, plan.flat, flip(over), scale);
  goals[side] = on && under ? local(goal, bone(on + '_' + o), on + '_' + o) : seated(goal);
  // The lower hand goes first and the other one comes down on it.
  const weight = t => ease(t / seconds), count = Math.round(seconds * 20);
  const targets = t => Object.fromEntries(Object.entries(goals).map(([name, g]) => [name, { ...g, weight: !under ? weight(t) : name === side ? weight((t - .22 * seconds) / .78) : weight(t / .85) }]));
  const model = handModel(skeleton, side), loose = restingHand(model), held = plan.grip ? preparedWrap(model, plan.grip * scale) ?? planWrap(skeleton, side, plan.grip * scale) : loose;
  const fingers = u => namedAngles(model, loose.map((x, i) => x + ease((u - .45) / .5) * (held[i] - x)));
  // Once the hands are there, the weight goes to one leg and then to the other.
  const there = seconds + .3, end = there + 1, load = t => -Math.sin(Math.PI / 2 * clamp((t - seconds) / .3, 0, 1)) + 2 * clamp(t - there, 0, 1);
  const motion = planArmMotion(skeleton, targets, { to: end, step: 1 / 20, spine: false, pose: t => posed(load(t)) });
  let result;
  const at = t => {
    posed(load(t));
    result = motion.solve(t);
    bone('pelvis').updateWorldMatrix(true, true);
    return { ...read(s), ...under && read(o) };
  };
  const path = smooth(unwind(Array.from({ length: count + 1 }, (_, i) => at(seconds * i / count)))), { bodyClearance, armClearance } = result;
  const sweep = unwind([path[count], ...Array.from({ length: 9 }, (_, i) => at(there + i / 8))]).slice(1);
  const keys = path.map((joints, i) => ({ joints, fingers: { [side]: fingers(i / count), ...under && { [other]: {} } } }));
  return { use, sides: under ? [side, other] : [side], seconds, keys, shifts: sweep.map(joints => blend([joints, path[count]], [1, -1])), clearance: { body: bodyClearance, arms: armClearance } };
}

// Angles run on past half a turn.
function unwind(list) {
  for (let i = 1; i < list.length; i++) for (const joint in list[i]) for (const key in list[i][joint])
    list[i][joint][key] -= 360 * Math.round((list[i][joint][key] - list[i - 1][joint][key]) / 360);
  return list;
}

// Take the haste out of a path, but keep both of its ends.
function smooth(list) {
  const last = list.length - 1, at = (from, i) => i < 0 ? blend([from[0], from[-i]], [2, -1]) : i > last ? blend([from[last], from[2 * last - i]], [2, -1]) : from[i];
  for (let pass = 0; pass < 3; pass++) list = list.map((_, i) => blend([at(list, i - 1), list[i], at(list, i + 1)], [.25, .5, .25]));
  return list;
}
