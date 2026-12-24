// What people do with their hands while they stand about or sit. Each use is planned
// once on the dressed figure, from the hang to where the hands stay, and kept
// as joint controls relative to the chest. Playback is a look-up.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { createBodyEnvelope, pressed, thickness } from '../shared/body-envelope.mjs';
import { drapes } from '../shared/cloth.mjs';
import { FINGERS, handModel, namedAngles } from '../shared/hand-model.mjs';
import { handSkin, patch, patchPoint, poseSkin, restingHand } from '../shared/hand-contact.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { planArmMotion } from './arm-motion.mjs';
import { foldArms } from './folded-arms.mjs';
import { planWrap, preparedWrap } from './handshapes.mjs';
import { rotation as turn, X } from './locomotion-rig.mjs';
import { blend } from './standing.mjs';

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const degrees = 180 / Math.PI, v = (...a) => new Vector3(...a), DOWN = v(0, -1, 0);
const worldPoint = object => object.getWorldPosition(v()), worldRotation = object => object.getWorldQuaternion(new Quaternion());
const ease = x => { const u = Math.min(1, Math.max(0, x)); return u * u * u * (10 + u * (6 * u - 15)); };
// The way of a hand that knows where it goes: fastest early on, then a longer
// slowing down.
const swift = x => { const u = Math.min(1, Math.max(0, x)); return u * u * u * (20 - u * (45 - u * (36 - 10 * u))); };
// Seconds by which a loose hand trails its forearm, and how far it bends at most.
const TRAIL = .07, MOST = .45;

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
// the right one `over`. `on` is the joint that carries them, usually the pelvis;
// for the right one it can be a joint of the left arm.
// `elbows` says which way the upper arms point, if the body leaves the choice.
// `clear` says on what stretch of the way back, from 0 to 1, the hands become
// free for something else.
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
    clear: [.05, .5],
    flat: true,
    elbows: [[.3, -.93, .12], [.3, -.93, .12]],
    under: ({ hip, k, height, seated }) => lie([.07 * k, hip.y + (.01 + .1 * height) * k, hip.z + .17 * k], [-.1, -.1, -1], seated ? [-.93, -.32, .15] : [-.75, -.65, .1]),
    over: ({ k }, { hand, palm, fingers }) => ({ on: 'hand', ...mirror({ position: hand, palmNormal: palm, fingerDir: fingers }), position: hand.clone().setX(-hand.x - .02 * k).addScaledVector(palm, -.034 * k), contact: 1 }),
  },
  // The right hand holds the left wrist in front of the lap.
  wrist: {
    clear: [.05, .5],
    flat: true,
    elbows: [[.3, -.93, .12], [.3, -.93, .12]],
    under: ({ hip, k, height }) => lie([.045 * k, hip.y + .1 * height * k, hip.z + .185 * k], [-.35, -.1, -1], [-.45, -.9, .12]),
    over: ({ k }, { hand, elbow }) => ({ on: 'hand', ...round(hand.clone().lerp(elbow, .06), hand.clone().sub(elbow), v(-.25, .1, 1), v(1, -.2, 0), { thick: .046 * k, reach: .075 * k }) }),
    grip: .029,
  },
  // The same behind the back.
  behind: {
    clear: [.5, 1],
    under: ({ hip, k }) => lie([.06 * k, hip.y + .03 * k, hip.z - .17 * k], [.1, 0, -1], [-.8, -.55, 0]),
    over: ({ k }, { hand, elbow }) => ({ on: 'hand', ...round(hand.clone().lerp(elbow, .06), hand.clone().sub(elbow), v(-.1, -.1, -1), v(1, -.3, 0), { thick: .046 * k, reach: .075 * k }) }),
    grip: .029,
  },
  // The forearms cross at the lower ribs, the right one in front, and its hand
  // holds the left upper arm or goes under it. The left hand goes under the
  // right arm.
  crossed: {
    clear: [.05, .5],
    on: 'spine_03',
    folds: true,
    shoulder: { lift: -3, protract: 11 },
    manners: { tucked: ['tuck', 'hold'], both: ['tuck', 'tuck'] },
    seconds: 1.22,
    // Seconds in which the trunk gives before the arms start.
    lead: .2,
    // How far the arms loosen when they shift a little.
    stir: .05,
    // The upper back rounds and the head comes down with it.
    body: { spine: { lean: 6 }, head: { pitch: -2 } },
  },
  // Leaning forward on a seat, the forearms on the thighs, one hand holds the
  // other between the knees.
  between: {
    seated: true,
    elbows: [[.35, -.85, .4], [.35, -.85, .4]],
    under: ({ knee, k }) => lie([.05 * k, knee.y + .06 * k, knee.z - .1 * k], [-.8, -.5, -.3], [-.45, -.45, .8]),
    over: ({ k }, { hand, fingers }) => ({ on: 'hand', ...round(hand.clone().addScaledVector(fingers, .075 * k), fingers, v(-.35, 1, 0), v(1, -.3, 0), { thick: .035 * k, reach: .085 * k }) }),
    grip: .032,
  },
  // The fingers in the front pocket of a pair of trousers, the thumb outside.
  pocket: {
    clear: [.3, .8],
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
// A skirt in front of the lap hangs on the legs of whoever stands.
function envelope(skeleton, press = 1, legs = false) {
  const body = createBodyEnvelope(skeleton), outline = body.read([], press, { legs }), n = v();
  return { outline: p => ({ gap: body.distance(outline, p, n), out: n.clone() }), radii: (s, share = .3) => pressed(body.radii[s], share) };
}
function settle(from, flat, { position, palmNormal, fingerDir, ...rest }, k) {
  if (!flat) return { position, palmNormal, fingerDir, ...rest };
  position = position.clone(); palmNormal = palmNormal.clone(); fingerDir = fingerDir.clone();
  for (let pass = 0; pass < 4; pass++) {
    // Fingers side by side reach over the dip between two thighs.
    const beside = fingerDir.clone().cross(palmNormal).multiplyScalar(.035 * k), wrist = from(position);
    const tips = [-1, 0, 1].map(i => from(position.clone().addScaledVector(fingerDir, .15 * k).addScaledVector(beside, i))).reduce((a, b) => b.gap < a.gap ? b : a);
    if (!Number.isFinite(wrist.gap + tips.gap)) break;
    const lean = clamp((tips.gap - .014 * k - wrist.gap + .035 * k) / (.15 * k), -.4, .4), axis = fingerDir.clone().cross(palmNormal).normalize();
    const turned = turn(axis, .8 * lean);
    palmNormal.applyQuaternion(turned);
    fingerDir.applyQuaternion(turned);
    position.addScaledVector(palmNormal, clamp(wrist.gap - .035 * k, -.06, .06) / Math.max(.5, -wrist.out.dot(palmNormal)));
  }
  return { position, palmNormal, fingerDir, ...rest };
}

// Plan a use. `pose(load, body)` poses the figure as it stands without it, with
// its weight from the right leg (-1) to the left (1) and what `body` adds to
// its joints. `side` is the hand that acts, `manner` one of several ways to do
// it, `height` goes from low in front of the lap (0) to the belt (1) and `pace`
// is how much time it takes, against the usual.
// Returns arm controls and finger angles from 0, hanging, to 1, the same for
// the way back, and what the arms do so that the hands stay in place while the
// weight moves. For somebody `seated` it returns the end alone.
export function planHandUse(human, use, { side = 'right', manner, height = 0, pose, pace = 1, scale = 1, seated = false } = {}) {
  const plan = HAND_USES[use], legal = Object.keys(HAND_USES).filter(name => seated || !HAND_USES[name].seated);
  if (!legal.includes(use)) throw new RangeError(`Unknown use of the hands ${use}. Expected ${legal.join(', ')}`);
  const manners = Object.keys(plan.manners ?? {});
  if (manner !== undefined && !manners.includes(manner)) throw new RangeError(`Unknown manner ${manner} of ${use}. Expected ${manners.join(', ') || 'none'}`);
  const { skeleton } = human, flip = side === 'left' ? mirror : x => x, other = side === 'left' ? 'right' : 'left', o = other[0], s = side[0];
  const bone = name => skeleton.getBoneByName(name), read = createArmReader(skeleton), seconds = (plan.seconds ?? 1.5) * (plan.folds ? .6 + .4 * pace : pace);
  // Clothes take their time to pose, so go back to a pose instead of asking for
  // it twice. The shoulders go back to what that pose asked of them as well.
  const known = new Map(), joints = [...skeleton.bones], root = joints[0].parent, { controls } = shoulderGirdle(skeleton);
  for (let above = root; above; above = above.parent) joints.push(above);
  function recall(load, bent) {
    const key = load + ' ' + bent;
    if (!known.has(key)) {
      pose(load, bent ? plan.body : undefined);
      known.set(key, { at: joints.map(b => ({ p: b.position.clone(), q: b.quaternion.clone() })), controls: { ...controls } });
    }
    return known.get(key);
  }
  function posed(load, share = 0) {
    const bent = plan.body ? share : 0, a = recall(load, bent === 1), b = bent > 0 && bent < 1 ? recall(load, true) : null;
    joints.forEach((joint, i) => {
      joint.position.copy(a.at[i].p);
      joint.quaternion.copy(a.at[i].q);
      if (b) { joint.position.lerp(b.at[i].p, bent); joint.quaternion.slerp(b.at[i].q, bent); }
    });
    Object.assign(controls, a.controls);
    root.updateWorldMatrix(true, true);
  }
  const start = () => posed(0, 1);
  const sign = side === 'left' ? -1 : 1, point = name => { const p = worldPoint(bone(name)); return p.setX(sign * p.x); };
  start();
  const body = { chest: point('spine_03'), hip: point('thigh_l').lerp(point('thigh_r'), .5), knee: point('calf_l').lerp(point('calf_r'), .5), k: scale, height, seated };
  let ways = plan.manners?.[manner ?? manners[0]], grip = i => ways ? ways[i] : i ? 'hold' : undefined;
  // Elbows stay at the sides, each a little ahead of its shoulder.
  const long = point('upperarm_' + s).distanceTo(point('lowerarm_' + s)), lower = point('lowerarm_' + s).distanceTo(point('hand_' + s));
  body.shoulders = [o, s].map(a => point('upperarm_' + a));
  if (plan.elbows) {
    body.elbows = plan.elbows.map(([x, y, z], i) => body.shoulders[i].clone().addScaledVector(v(i ? -x : x, y, z).normalize(), long));
  }
  const { outline, radii } = envelope(skeleton, plan.folds ? .4 : 1, !seated), across = p => outline(v(sign * p.x, p.y, p.z));
  // Bend an arm towards a goal: the elbow goes where the forearm fits round the
  // body and past the other one, and the hand as far as the forearm reaches.
  const strain = [0, 0];
  function fold(i, goal, past) {
    const [x0, y, z0] = plan.elbows[i];
    let best = { cost: Infinity };
    for (let a = -3; a <= 5; a++) for (let b = -3; b <= 8; b++) {
      const x = x0 + .08 * a, z = z0 + .08 * b, elbow = body.shoulders[i].clone().addScaledVector(v(i ? -x : x, y, z).normalize(), long), wrist = goal.position;
      const short = elbow.distanceTo(goal.position) - lower;
      let cost = .12 * (a * a + b * b) + (short / (.03 * scale)) ** 2;
      for (let j = 0; j <= 6; j++) {
        const p = elbow.clone().lerp(wrist, j / 6), into = .03 * scale - across(p).gap;
        if (into > 0) cost += (into / .016) ** 2;
        if (past) {
          const along = past[1].clone().sub(past[0]), q = past[0].clone().addScaledVector(along, clamp(p.clone().sub(past[0]).dot(along) / along.lengthSq(), 0, 1)), close = .08 * scale - p.distanceTo(q) * (p.z + p.y < q.z + q.y ? -1 : 1);
          if (close > 0) cost += (close / .02) ** 2 / 2;
        }
      }
      if (cost < best.cost) best = { cost, elbow, short };
    }
    body.elbows[i] = best.elbow;
    strain[i] = best.short;
    return goal;
  }
  const pole = i => body.elbows && { elbowFrame: seat, elbowPole: bone(seat).worldToLocal(body.elbows[i].clone().setX(sign * body.elbows[i].x)) };
  if (use === 'strap' && !(body.strap = strapOf(human, body.chest.y + .1 * scale))) throw new Error('No strap to hold in front of the shoulder');
  // The shoulders come forward for folded arms, which lie on a trunk that leans
  // or turns as on an upright one.
  const line = body.shoulders[0].clone().sub(body.shoulders[1]).normalize(), up = body.shoulders[0].clone().lerp(body.shoulders[1], .5).sub(body.hip), ahead = line.clone().cross(up).normalize();
  const lean = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(line, ahead.clone().cross(line), ahead)), level = lean.clone().invert(), upright = p => p.applyQuaternion(level), leaned = p => p.applyQuaternion(lean);
  // A hand lies on the whole sleeve, which stands off a little where the arm bends.
  const full = plan.folds && radii(o, 1.1).upper, held = full && thickness(full, .6);
  const brought = i => upright(body.shoulders[i].clone()).add(v(i ? -.012 : .012, 0, .048).multiplyScalar(scale));
  const lay = holds => foldArms({ shoulders: [brought(0), brought(1)], upper: long, lower, palm: point('hand_' + s).distanceTo(point('middle_01_' + s)), scale, radii: [radii(o), radii(s)], held, holds,
    gap: p => { const { gap, out } = across(leaned(p.clone())); return { gap, out: upright(out.setX(sign * out.x)) }; } });
  let folded = plan.folds && lay(grip(1) === 'hold');
  // A hand that does not get round the other arm goes under it.
  if (folded && manner === undefined && folded.strain > .02 * scale) { manner = 'both'; ways = plan.manners.both; folded = lay(false); }
  if (folded) for (const p of [...folded.elbows, ...folded.hands.flatMap(hand => [hand.position, hand.fingerDir, hand.palmNormal])]) leaned(p);
  if (folded) { body.elbows = folded.elbows; strain[0] = folded.strain; }
  const first = folded ? folded.hands[0] : plan.under?.(body), below = first && plan.elbows ? fold(0, first) : first, under = below && settle(outline, plan.flat, flip(below), scale);
  // Hands on the hips and the lap go with the hips, those on the chest with it.
  const seat = plan.on ?? 'pelvis', carried = goal => ({ ...local(goal, bone(seat), seat), ...plan.shoulder && { shoulder: plan.shoulder } });
  const goals = {};
  if (under) {
    goals[other] = { ...carried(under), ...pole(0) };
    planArmMotion(skeleton, () => ({ [other]: goals[other] }), { to: .1, pose: start, spine: false }).solve(.1);
    bone('pelvis').updateWorldMatrix(true, true);
  }
  const arm = { shoulder: point('upperarm_' + o), elbow: point('lowerarm_' + o), hand: point('hand_' + o) };
  if (under) Object.assign(arm, { palm: flip(under).palmNormal, fingers: flip(under).fingerDir });
  let { on, ...over } = folded ? folded.hands[1] : plan.over(body, arm);
  if (plan.elbows) over = fold(1, over, [arm.elbow, arm.hand]);
  const goal = under ? flip(over) : settle(outline, plan.flat, flip(over), scale);
  goals[side] = { ...on && under ? local(goal, bone(on + '_' + o), on + '_' + o) : carried(goal), ...pole(1) };
  const bar = folded ? held : plan.grip * scale;
  const model = handModel(skeleton, side), loose = restingHand(model); let wrap = bar ? preparedWrap(model, bar) ?? planWrap(skeleton, side, bar) : loose;
  // The arm that is held comes to lie a little off its place, and the hand
  // follows it there.
  if (folded && grip(1) === 'hold') {
    const at = (from, to) => from.clone().lerp(to, .67), meant = at(leaned(brought(0)), body.elbows[0]);
    const settled = () => { planArmMotion(skeleton, () => goals, { to: .1, pose: start, spine: false, laid: true }).solve(.1); bone('pelvis').updateWorldMatrix(true, true); };
    settled();
    const aside = at(point('upperarm_' + o), point('lowerarm_' + o)).sub(meant);
    body.elbows[1].addScaledVector(aside, .5);
    // The palm lies on the sleeve that is really there, both of its edges. The
    // arms make room for each other as it does, so look again.
    const press = ([deep, roll]) => {
      start();
      const turned = new Quaternion().setFromAxisAngle(over.fingerDir, roll), palmNormal = over.palmNormal.clone().applyQuaternion(turned);
      goals[side] = { ...carried(flip({ ...over, palmNormal, position: over.position.clone().add(aside).addScaledVector(palmNormal, deep) })), ...pole(1) };
      settled();
      return palmOff(skeleton, side, wrap);
    };
    const far = ([deep, roll]) => Math.hypot(deep, .04 * roll);
    let laid = palmOff(skeleton, side, wrap), off = press(laid);
    for (let pass = 0; pass < 5 && far(off) > .002; pass++) {
      const next = laid.map((x, i) => clamp(x + .7 * off[i], i ? -.5 : -.05, i ? .5 : .05)), left = press(next);
      if (far(left) < far(off)) [laid, off] = [next, left]; else break;
    }
    press(laid);
    start();
  }
  // On the way there one hand leads and the other follows. Once the hands are
  // there, the weight goes to one leg and then to the other. On the way back the
  // outer arm falls first. Folded arms just fall apart, sooner than they folded.
  const there = seconds + .3, away = there + 1.4, leaves = folded ? Math.max(.86, .7 * seconds) : .72 * seconds, end = away + leaves;
  const going = (t, name) => !under ? ease(t / leaves) : folded ? swift((t / leaves - (name === side ? 0 : .1)) / .9) : name === side ? ease(t / leaves / .82) : ease((t / leaves - .16) / .84);
  const weight = (t, name) => t > away ? 1 - going(t - away, name) : !under ? ease(t / seconds) : folded ? swift(name === other ? t / seconds / .84 : (t / seconds - .14) / .86) : name === other ? ease(t / seconds / .8) : ease((t / seconds - .15) / .85);
  // Folding arms, the second one starts while the first is still on its way,
  // swings round it in front and lands on it. It keeps its distance in a way
  // that leaves its speed one peak. Unfolding is a movement of its own: both
  // forearms drop and swing apart.
  const inSeat = p => v(sign * p[0], p[1], p[2]).multiplyScalar(scale).applyQuaternion(worldRotation(bone(seat)).invert());
  const swing = folded && { [side]: { there: inSeat([0, .03, .24]), back: inSeat([-.16, -.2, .3]) }, [other]: { back: inSeat([.16, -.3, .12]) } };
  const aside = (g, name, t) => {
    const w = weight(t, name), by = swing[name][t > away ? 'back' : 'there'];
    if (!by) return g;
    const share = t > away ? 1 - w : 1 - w * w, off = by.clone().multiplyScalar(share);
    return { ...g, position: g.position.clone().add(off), ...name === side && t <= away && { elbowPole: g.elbowPole.clone().add(off) } };
  };
  const targets = t => Object.fromEntries(Object.entries(goals).map(([name, g]) => [name, { ...folded ? aside(g, name, t) : g, weight: weight(t, name) }]));
  // On the way the fingers hang curled, as in any hand that has nothing to do.
  const curls = loose.map((x, j) => ['mcp', 'pip', 'dip'].includes(model.angles[j].control) ? .45 * x : 0);
  const fingers = (u, curl = 0) => Object.fromEntries((under ? [side, other] : [side]).map((name, i) => { const to = grip(1 - i) === 'hold' ? wrap : folded ? loose : i ? flat : null; return [name, to ? namedAngles(model, loose.map((x, j) => x + u * (to[j] - x) + curl * curls[j])) : {}]; }));
  const about = { use, strain: Math.max(...strain) / scale, manner: manner ?? manners[0], sides: under ? [side, other] : [side], body: plan.body, clear: plan.clear };
  const load = t => seated ? 0 : -Math.sin(Math.PI / 2 * clamp((t - seconds) / .3, 0, 1)) + 2 * clamp(t - there, 0, 1) - Math.sin(Math.PI / 2 * clamp((t - there - 1) / .4, 0, 1));
  const bent = t => t > away ? 1 - ease((t - away) / leaves / .8) : folded ? ease(t / seconds / .9) : ease((t / seconds - .3) / .7);
  const motion = planArmMotion(skeleton, targets, { to: seated ? seconds : end, step: 1 / 20, spine: false, laid: Boolean(folded), pose: t => posed(load(t), bent(t)) });
  let result;
  const at = t => {
    posed(load(t), bent(t));
    result = motion.solve(t);
    bone('pelvis').updateWorldMatrix(true, true);
    return { ...read(s), ...under && read(o) };
  };
  const track = (from, long) => { const n = Math.round(long * 20), times = Array.from({ length: n + 1 }, (_, i) => from + long * i / n); return folded ? trailing(times) : times.map(at); };
  // A loose hand trails behind its forearm and arrives a little after it. Arms
  // with a longer way take longer over it.
  let quickest = 0;
  const unhurried = () => { const longer = clamp(quickest / 2, 1, 1.4); quickest = 0; return longer; };
  function trailing(times) {
    const names = [s, o], arms = names.flatMap(a => ['clavicle_', 'scapula_', 'upperarm_', 'lowerarm_', 'hand_'].map(name => bone(name + a))), chest = bone('spine_03');
    const way = times.map(t => { at(t); const back = worldRotation(chest).invert(); return { arms: arms.map(b => b.quaternion.clone()), fore: names.map(a => back.clone().multiply(worldRotation(bone('lowerarm_' + a)))), at: names.map(a => chest.worldToLocal(worldPoint(bone('hand_' + a)))) }; });
    return times.map((t, i) => {
      if (i) for (const j of [0, 1]) quickest = Math.max(quickest, way[i].at[j].distanceTo(way[i - 1].at[j]) / (t - times[i - 1]));
      posed(load(t), bent(t));
      arms.forEach((b, j) => b.quaternion.copy(way[i].arms[j]));
      root.updateWorldMatrix(true, true);
      const before = way[Math.max(0, i - 1)], after = way[Math.min(times.length - 1, i + 1)], late = i && i < times.length - 1 ? TRAIL / (times[i + 1] - times[i - 1]) : 0;
      if (late) names.forEach((a, j) => {
        const turned = before.fore[j].clone().multiply(after.fore[j].clone().invert()), angle = 2 * Math.acos(clamp(Math.abs(turned.w), 0, 1)), go = MOST * Math.tanh(late * angle / MOST);
        if (angle > 1e-4) turned.slerp(new Quaternion(), 1 - go / angle);
        const hand = bone('hand_' + a), back = worldRotation(chest), world = back.clone().multiply(turned).multiply(back.invert()).multiply(worldRotation(hand));
        hand.quaternion.copy(worldRotation(hand.parent).invert().multiply(world));
        hand.updateWorldMatrix(false, true);
      });
      return { ...read(s), ...read(o) };
    });
  }
  const path = smooth(unwind(track(0, seconds))), longer = unhurried(), rest = path.at(-1), { bodyClearance, armClearance } = result;
  if (folded && grip(1) === 'hold') wrap = laidRound(skeleton, side, wrap, loose);
  // Where the lower one of two hands lies on the body, as it does at the end.
  const flat = under && plan.flat ? laidFlat(skeleton, other, outline) : null;
  // Arms that get into each other's way end up elsewhere than they were laid,
  // at once or as the weight goes from leg to leg.
  if (body.elbows) {
    posed(0, 1);
    const laid = body.elbows.map((_, i) => bone(seat).worldToLocal(v(sign * body.elbows[i].x, body.elbows[i].y, body.elbows[i].z)));
    for (const t of seated ? [seconds] : [seconds, there, there + .25, there + .5, there + .75, there + 1]) {
      at(t);
      const off = [o, s].map((a, i) => worldPoint(bone('lowerarm_' + a)).distanceTo(bone(seat).localToWorld(laid[i].clone())) / scale);
      about.strain = Math.max(about.strain, ...off.map(x => x - .03));
    }
  }
  // So do those that end up inside one another.
  if (folded) about.strain = Math.max(about.strain, -1.8 * armClearance / scale);
  // Whoever sits does not shift weight, and takes the end alone.
  if (seated) return { ...about, joints: rest, fingers: fingers(1) };
  const sweep = unwind([rest, ...track(there, 1).filter((_, i) => i % 2 === 0)]).slice(1), home = smooth(unwind([rest, ...track(away, leaves)]).slice(1)), slower = unhurried();
  // The way back starts where the way there ended.
  const off = blend([rest, home[0]], [1, -1]), back = home.map((joints, i) => blend([joints, off], [1, 1 - i / (home.length - 1)]));
  const keyed = (list, shut) => list.map((joints, i) => ({ joints, fingers: fingers(shut(i / (list.length - 1)), folded ? 4 * i * (list.length - 1 - i) / (list.length - 1) ** 2 : 0), bent: bent((shut === closing ? 0 : away + 1e-9) + i / (list.length - 1) * (shut === closing ? seconds : leaves)) }));
  const closing = u => ease((u - .45) / .5), opening = u => 1 - ease(u / .4);
  return { ...about, seconds: seconds * longer, leaves: leaves * slower, lead: plan.lead ?? 0, stir: plan.stir ?? 0, keys: keyed(path, closing), back: keyed(back, opening), shifts: sweep.map(joints => blend([joints, rest], [1, -1])),
    clearance: { body: bodyClearance, arms: armClearance } };
}

// How deep a hand presses in a sleeve: up to a centimetre, but no more than
// half of what the cloth stands off the arm.
const give = ({ sleeve, skin }) => Math.min(.009, .5 * (sleeve - skin));
// How far the palm has to go on until it lies on the sleeve of the other arm, in
// metres, and how far it has to roll round its fingers until both edges do.
function palmOff(skeleton, side, shape) {
  const skin = handSkin(skeleton, side), worn = drapes.get(skeleton), hand = skeleton.getBoneByName('hand_' + side[0]);
  if (!skin || !worn) return [0, 0];
  poseSkin(skin, shape);
  const [palm, near, far] = ['palm', 'index.proximal.pad', 'pinky.proximal.pad'].map(name => hand.localToWorld(patchPoint(skin, patch(skin, name)).clone()));
  const over = worn.outline(side === 'left' ? 'right' : 'left', palm), off = p => { const at = over(p); return at.out - at.sleeve + .4 * give(at); }, [a, b] = [off(near), off(far)];
  return [clamp((off(palm) + a + b) / 3, -.03, .03), clamp((b - a) / near.distanceTo(far), -.35, .35)];
}
// Each finger closes link by link until it lies on that sleeve. An arm that is
// held at a slant is nearer to some fingers than to others.
function laidRound(skeleton, side, shape, loose) {
  const skin = handSkin(skeleton, side), worn = drapes.get(skeleton), model = handModel(skeleton, side), hand = skeleton.getBoneByName('hand_' + side[0]), links = ['mcp', 'pip', 'dip'];
  if (!skin || !worn) return shape;
  // Side by side, as they hang.
  shape = shape.map((value, i) => ['spread', 'cup'].includes(model.angles[i].control) ? loose[i] : value);
  poseSkin(skin, shape);
  const place = name => hand.localToWorld(patchPoint(skin, patch(skin, name)).clone()), at = worn.outline(side === 'left' ? 'right' : 'left', place('palm'));
  const closed = FINGERS.map(() => [0, 0, 0]);
  const bent = () => shape.map((value, i) => { const { digit, control } = model.angles[i], f = FINGERS.indexOf(digit), l = links.indexOf(control); return f < 0 || l < 0 ? value : value * closed[f][l]; });
  // A link stops once it or a further one lies on the cloth, and the next goes on.
  const beyond = [['proximal.pad', 'middle.pad', 'pad', 'tip'], ['middle.pad', 'pad', 'tip'], ['pad', 'tip']];
  const going = FINGERS.map(() => 0);
  for (let pass = 0; pass < 60 && going.some(l => l < 3); pass++) {
    const last = closed.map(x => [...x]);
    going.forEach((l, f) => { for (let i = l; i < 3; i++) closed[f][i] += .08; });
    poseSkin(skin, bent());
    going.forEach((l, f) => {
      if (l > 2) return;
      const lies = beyond[l].some(name => { const p = at(place(FINGERS[f] + '.' + name)); return p.along > 0 && p.along < 1 && p.out < p.sleeve - give(p); });
      if (lies) { closed[f] = last[f]; going[f]++; } else if (closed[f][l] > 1.7) going[f]++;
    });
  }
  // Neighbours lie side by side.
  for (const f of [1, 2, 3, 2, 1, 0]) for (const g of [f - 1, f + 1]) if (g in closed) for (let l = 0; l < 3; l++) closed[f][l] = Math.min(closed[f][l], closed[g][l] + .35);
  return bent();
}

// Fingers that hang curled would dip into the clothes below them, so each one
// opens until it lies on top.
function laidFlat(skeleton, side, outline) {
  const skin = handSkin(skeleton, side);
  // Hands sketched with a few points have no pads to lay down.
  if (!skin || skin.members.slice(0, 5).some(list => list.length < 30)) return null;
  const model = handModel(skeleton, side), hand = skeleton.getBoneByName('hand_' + side[0]), loose = restingHand(model), open = FINGERS.map(() => 1);
  const bent = () => loose.map((value, i) => { const { digit, control } = model.angles[i], f = FINGERS.indexOf(digit); return f >= 0 && ['mcp', 'pip', 'dip'].includes(control) ? value * open[f] : value; });
  for (let pass = 0; pass < 12; pass++) {
    poseSkin(skin, bent());
    const sinks = FINGERS.map(name => ['middle.pad', 'pad', 'tip'].some(part => outline(hand.localToWorld(patchPoint(skin, patch(skin, name + '.' + part)).clone())).gap < -.002));
    if (!sinks.some(Boolean)) break;
    sinks.forEach((sinks, f) => { if (sinks) open[f] -= .1; });
  }
  return bent();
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
  // Next to an end less of it, or the path would set out and arrive at speed.
  for (let pass = 0; pass < 3; pass++) list = list.map((_, i) => { const share = .25 * Math.min(1, i / 3, (last - i) / 3); return blend([at(list, i - 1), list[i], at(list, i + 1)], [share, 1 - 2 * share, share]); });
  return list;
}
