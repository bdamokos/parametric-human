// Two people in everyday contact: a friendly hug, a closed dance hold, a hand
// up from a chair. Metres, seconds and degrees, +Y up. Any two adults, dressed.
//
// 1. A script says where the joints of two people of one height are at any
//    moment. 2. interaction-mesh.mjs takes that over to the limbs of the two real
//    ones, so that whoever is taller bends and whoever is shorter reaches up.
// 3. Feet, hips and trunks follow by closed forms over planted feet, the hands
//    by hand-ik.mjs. 4. The plan measures skin and clothes at contact and
//    through the lift: how near the trunks may come, where each palm and its
//    fingers meet, and which elbow stays clear. Hands follow the joint under
//    the contact as the two people move.
//
// Method: E. S. L. Ho, T. Komura and C.-L. Tai, "Spatial relationship preserving
// character motion adaptation", ACM Transactions on Graphics 29(4), 2010. What
// people do with arms, heads and feet, and all timings, are choices, looked at
// in pictures.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { bodyCapsules } from './body-capsules.mjs';
import { measureLegs } from './footstep-pose.mjs';
import { armChain } from './hand-ik.mjs';
import { buildInteractionMesh, deformInteractionMesh } from './interaction-mesh.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { solveStanding } from './standing.mjs';
import { closeScripts } from './close-scripts.mjs';
import { createBodyEnvelope } from '../shared/body-envelope.mjs';
import { drapes } from '../shared/cloth.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { encloses, handSkin, patch, patchPoint, poseSkin, relax } from '../shared/hand-contact.mjs';
import { anglesOf, FINGERS, handModel, syncHelpers } from '../shared/hand-model.mjs';
import { coverOf } from '../shared/own-geometry.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { inTurn } from '../shared/spare-time.mjs';
import { createSurfaceReader, found, inside, nearest, surfaceOf } from '../shared/worn-surface.mjs';

const { clamp } = MathUtils, degree = Math.PI / 180, sides = ['left', 'right'], who = ['a', 'b'];
// Where a hand starts before its fingers follow the cloth. At ease: fingers side
// by side and a little bent, the thumb loosely beside them. Round an arm: bent.
const finger = (mcp, pip, dip, spread) => ({ mcp, pip, dip, spread });
const SHAPES = {
  ease: { index: finger(3, 7, 3, -2), middle: finger(4, 8, 3, 0), ring: finger(5, 9, 4, 2), pinky: finger(7, 11, 5, 4), thumb: { abduct: -12, flex: 3, roll: 5, mcp: 6, ip: 8 } },
  rest: { index: finger(9, 12, 4, -2), middle: finger(10, 13, 5, 0), ring: finger(11, 14, 6, 1), pinky: finger(12, 15, 7, 3), thumb: { abduct: -6, flex: 5, roll: 7, mcp: 8, ip: 10 } },
  back: { index: finger(11, 15, 5, 2), middle: finger(12, 17, 6, 0), ring: finger(14, 19, 7, -2), pinky: finger(16, 22, 8, -4), thumb: { abduct: 2, flex: 0, roll: 5, mcp: 6, ip: 8 } },
  sleeve: { index: finger(20, 26, 10, 1), middle: finger(22, 29, 12, 0), ring: finger(24, 31, 14, -1), pinky: finger(27, 34, 15, -2), thumb: { abduct: -9, flex: 9, roll: 10, mcp: 8, ip: 11 } },
  clasp: { index: finger(25, 31, 12, 1), middle: finger(29, 34, 13, 0), ring: finger(32, 38, 15, -1), pinky: finger(35, 40, 16, -2), thumb: { abduct: -8, flex: 13, roll: 12, mcp: 13, ip: 15 } },
  round: { index: finger(32, 45, 22, -1), middle: finger(38, 48, 24, 0), ring: finger(41, 50, 25, 1), pinky: finger(45, 51, 26, 3), thumb: { abduct: 22, flex: 4, roll: 16, mcp: 12, ip: 18 } },
};
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z), Y = v(0, 1, 0);
const sleeveTimes = [.31, .42, .45, .48, .55, .61, .8, .84, 1];
const at = bone => v().setFromMatrixPosition(bone.matrixWorld);
const turned = (yaw, lean = 0, twist = 0, side = 0) => new Quaternion().setFromAxisAngle(Y, yaw * degree)
  .multiply(new Quaternion().setFromAxisAngle(v(1, 0, 0), lean * degree)).multiply(new Quaternion().setFromAxisAngle(Y, twist * degree)).multiply(new Quaternion().setFromAxisAngle(v(0, 0, 1), -side * degree));

// Joints of a standing adult as shares of the height: the average figure of the
// library, rounded.
const BODY = { hips: .5275, hip: .06, thigh: .234, shank: .2385, ankle: .055, waist: .092, neck: .3335, head: .4, shoulder: [.097, .289], upper: .158, fore: .15 };
const NAMES = ['pelvis', 'waist', 'neck', 'head', 'shoulder_l', 'shoulder_r', 'elbow_l', 'elbow_r', 'wrist_l', 'wrist_r', 'hip_l', 'hip_r', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r'];
const BONES = { pelvis: 'pelvis', waist: 'spine_02', neck: 'neck_01', head: 'head', shoulder: 'upperarm', elbow: 'lowerarm', wrist: 'hand', hip: 'thigh', knee: 'calf', ankle: 'foot' };
const LINKS = [['pelvis', 'waist'], ['waist', 'neck'], ['pelvis', 'neck'], ['neck', 'head'], ['hip_l', 'hip_r'],
  ...['l', 'r'].flatMap(s => [['neck', 'shoulder_' + s], ['waist', 'shoulder_' + s], ['pelvis', 'hip_' + s], ['waist', 'hip_' + s], ['shoulder_' + s, 'elbow_' + s], ['elbow_' + s, 'wrist_' + s], ['hip_' + s, 'knee_' + s], ['knee_' + s, 'ankle_' + s]])];
const id = (body, name) => body * NAMES.length + NAMES.indexOf(name);
const boneOf = name => { const [part, side] = name.split('_'); return BONES[part] + (side ? '_' + side : ''); };

// The middle joint of two links between two ends, on the side of `pole`.
function middle(from, to, a, b, pole) {
  const axis = to.clone().sub(from), d = clamp(axis.length(), Math.abs(a - b) + 1e-6, (a + b) * .9995);
  axis.normalize();
  const along = (a * a - b * b + d * d) / (2 * d), out = pole.clone().addScaledVector(axis, -pole.dot(axis)).normalize();
  return { joint: from.clone().addScaledVector(axis, along).addScaledVector(out, Math.sqrt(Math.max(0, a * a - along * along))), end: from.clone().addScaledVector(axis, d) };
}

// --- The two of the script ---------------------------------------------------

// Keys { t, own | on: [left, up, forward] } in shares of the height, in the frame
// of the own or of the partner's trunk. A smooth curve through all of them.
function through(keys, t, place) {
  const n = keys.length, last = n - 1;
  if (t <= keys[0].t) return place(keys[0]);
  if (t >= keys[last].t) return place(keys[last]);
  let i = 0;
  while (t > keys[i + 1].t) i++;
  const p = j => place(keys[j]), h = keys[i + 1].t - keys[i].t, u = (t - keys[i].t) / h;
  // It comes to rest at the ends and where it stays for two keys.
  const speed = j => j <= 0 || j >= last || keys[j].rest ? v() : p(j + 1).sub(p(j - 1)).divideScalar(keys[j + 1].t - keys[j - 1].t);
  const uu = u * u, uuu = uu * u;
  return p(i).multiplyScalar(2 * uuu - 3 * uu + 1).addScaledVector(speed(i), h * (uuu - 2 * uu + u)).addScaledVector(p(i + 1), 3 * uu - 2 * uuu).addScaledVector(speed(i + 1), h * (uuu - uu));
}

function reference(script, t, H) {
  const now = who.map(name => script[name].body(t)), trunks = now.map(({ x, z, yaw, lean = 0, twist = 0, side = 0, drop = 0 }) => {
    const pelvis = v(x, BODY.hips - drop, z), turn = turned(yaw, lean, twist, side);
    return { pelvis, turn, on: p => v(...p).applyQuaternion(turn).add(pelvis) };
  });
  const points = now.flatMap((body, i) => {
    const { pelvis, turn, on } = trunks[i], level = turned(body.yaw), out = {};
    Object.assign(out, { pelvis, waist: on([0, BODY.waist, 0]), neck: on([0, BODY.neck, 0]), head: on([0, BODY.head, .015]) });
    for (const side of sides) {
      const s = side[0], sign = s === 'l' ? 1 : -1, arm = script[who[i]].arms[side], foot = body.feet[side];
      out['shoulder_' + s] = on([sign * BODY.shoulder[0], BODY.shoulder[1], 0]);
      const wrist = through(arm.keys, t, key => (key.own ? trunks[i] : trunks[1 - i]).on(key.own ?? key.on));
      const pole = through(arm.keys, t, key => v(...(key.pole ?? [sign * .5, -1, -.2]))).applyQuaternion(turn);
      const bent = middle(out['shoulder_' + s], wrist, BODY.upper, BODY.fore, pole);
      out['elbow_' + s] = bent.joint;
      out['wrist_' + s] = bent.end;
      out['hip_' + s] = v(sign * BODY.hip, 0, 0).applyQuaternion(level).add(pelvis);
      const ankle = v(foot.x, BODY.ankle + (foot.lift ?? 0), foot.z), leg = middle(out['hip_' + s], ankle, BODY.thigh, BODY.shank, v(0, 0, 1).applyQuaternion(level));
      out['knee_' + s] = leg.joint;
      out['ankle_' + s] = ankle;
    }
    return NAMES.map(name => out[name].clone().multiplyScalar(H).toArray());
  });
  return { now, points };
}

// --- The real two ------------------------------------------------------------

function measure(human) {
  human.setPose({ surfaceY: 0 });
  const { bones, skeleton } = human, own = Object.fromEntries(NAMES.map(name => [name, at(bones[boneOf(name)])])), legs = measureLegs(skeleton);
  const hip = own.hip_l.clone().add(own.hip_r).multiplyScalar(.5), up = own.neck.clone().sub(hip);
  const sleeves = bodyCapsules(human).filter(c => c.part === 'upper_arm' || c.part === 'forearm').map(({ part, side, a, b, radius }) => {
    const bone = bones[(part === 'upper_arm' ? 'upperarm_' : 'lowerarm_') + side[0]], into = bone.matrixWorld.clone().invert();
    return { side, bone, a: v(...a).applyMatrix4(into), b: v(...b).applyMatrix4(into), radius };
  });
  return { human, legs, sleeves, height: own.head.y / (BODY.hips + BODY.head), ankle: own.ankle_l.y, lengths: LINKS.map(([a, b]) => own[a].distanceTo(own[b])),
    hip: hip.clone().sub(own.pelvis), rest: Math.atan2(up.z, up.y) / degree, trunk: up.length(), wide: own.shoulder_l.distanceTo(own.shoulder_r) / 2,
    feet: Object.fromEntries(sides.map(side => [side, own['ankle_' + side[0]].clone().sub(hip).setY(0)])),
    footAngle: sides.map(side => {
      const s = side[0], ankle = own['ankle_' + s];
      return ankle.clone().sub(own['knee_' + s]).angleTo(at(bones['ball_' + s]).sub(ankle)) / degree;
    }),
    // The shoulders as the chest carries them, whatever the arms do.
    shoulder: Object.fromEntries(sides.map(side => [side, own['shoulder_' + side[0]].clone().applyMatrix4(bones.spine_03.matrixWorld.clone().invert())])),
    reader: createSurfaceReader(human), envelope: createBodyEnvelope(skeleton) };
}

// One moment in the numbers a pose needs: hip centre, lean,
// side and drop, both ankles, and wrists and elbows from the hip centre.
const WIDTH = 23;
function carry(script, people, t, H) {
  const { now, points } = reference(script, t, H), mesh = buildInteractionMesh(points);
  const lengths = people.flatMap(({ lengths }, i) => LINKS.map(([a, b], k) => ({ a: id(i, a), b: id(i, b), length: lengths[k] })));
  const pins = [0, 1].flatMap(i => ['ankle_l', 'ankle_r'].map(name => {
    const [x, y, z] = points[id(i, name)];
    return { point: id(i, name), target: [x, y - BODY.ankle * H + people[i].ankle, z], weight: 200 };
  }));
  // Trunks keep the room that they have in the script.
  const apart = script.room ? [{ a: [id(0, 'waist'), id(0, 'neck')], b: [id(1, 'waist'), id(1, 'neck')], distance: script.room * H }] : [];
  const { points: moved } = deformInteractionMesh(mesh, { lengths, pins, apart }), row = [];
  people.forEach((person, i) => {
    const p = name => v(...moved[id(i, name)]), { yaw } = now[i], hip = p('hip_l').add(p('hip_r')).multiplyScalar(.5), back = turned(-yaw);
    const up = p('neck').sub(hip).applyQuaternion(back), reach = person.legs.length + person.ankle - .004;
    // People rather bow than go down on their knees for each other.
    const low = now[i].drop * H, bow = Math.max(0, .7 * (reach - hip.y - low));
    row.push(hip.x, hip.z, Math.atan2(up.z, up.y) / degree - person.rest + Math.min(10, 70 * bow), Math.atan2(up.x, Math.hypot(up.y, up.z)) / degree, Math.max(.004, reach - hip.y - bow));
    for (const s of ['l', 'r']) { const [x, , z] = moved[id(i, 'ankle_' + s)]; row.push(x, z, (now[i].feet[s === 'l' ? 'left' : 'right'].lift ?? 0) * H); }
    for (const name of ['wrist_l', 'wrist_r', 'elbow_l', 'elbow_r']) row.push(...p(name).sub(hip).toArray());
  });
  return row;
}

// A smooth curve through rows at even times.
function sample({ rows, step }, t) {
  const last = rows.length - 1, x = clamp(t / step, 0, last), i = Math.min(last - 1, Math.floor(x)), f = x - i;
  const w = [f * (f * (2 - f) - 1) / 2, (f * f * (3 * f - 5) + 2) / 2, f * (f * (4 - 3 * f) + 1) / 2, f * f * (f - 1) / 2];
  return rows[0].map((_, k) => w.reduce((sum, share, j) => sum + share * rows[clamp(i - 1 + j, 0, last)][k], 0));
}

function read(plan, t) {
  const row = sample(plan.track, t), turn = new Quaternion().setFromAxisAngle(Y, plan.at.yaw * degree), out = p => p.applyQuaternion(turn);
  return who.map((name, i) => {
    const r = row.slice(i * WIDTH, (i + 1) * WIDTH), body = plan.script[name].body(t), shift = plan.shift[i], place = (x, z) => out(v(x + shift.x, 0, z + shift.z)).add(v(plan.at.x, 0, plan.at.z));
    const [x, z, lean, side, drop] = r, hip = place(x, z);
    return { hip, lean, side, drop, body, yaw: body.yaw + plan.at.yaw,
      feet: { left: { p: place(r[5], r[6]), lift: r[7] }, right: { p: place(r[8], r[9]), lift: r[10] } },
      wrist: { left: out(v(...r.slice(11, 14))), right: out(v(...r.slice(14, 17))) }, elbow: { left: out(v(...r.slice(17, 20))), right: out(v(...r.slice(20, 23))) } };
  });
}

// The body without its arms.
function stand(person, now, t) {
  if (now.body.instead) return now.body.instead(person, now, t);
  const { human, legs, feet: rest } = person, { hip, lean, side, drop, body, yaw, feet } = now, back = turned(-yaw);
  const pelvis = { lean: (body.hinge ?? .45) * lean, side: .35 * side };
  const placed = Object.fromEntries(sides.map(name => {
    const p = feet[name].p.clone().sub(hip).applyQuaternion(back).sub(rest[name]), { turn = 0 } = body.feet[name];
    return [name, { x: p.x, z: p.z, y: feet[name].lift, turn: turn }];
  }));
  let ease = drop, stance = solveStanding(legs, { pelvis, ease, feet: placed });
  // Over a staggered stance, dropping both hips too far sends the rear
  // knee past the ankle. Keep the soles level and ease the hips up instead.
  for (let k = 0; k < 4; k++) {
    const excess = Math.max(0, ...sides.map((side, i) => person.footAngle[i] - stance.joints['ankle_' + side[0]].flex - 95));
    if (!excess || ease <= .004) break;
    ease = Math.max(.004, ease - .003 * legs.length * excess);
    stance = solveStanding(legs, { pelvis, ease, feet: placed });
  }
  const { joints } = stance;
  const { head = {}, morphs = {} } = body;
  human.setPose({ surfaceY: 0, root: { x: hip.x, z: hip.z, yaw: yaw * degree }, joints: { ...joints, pelvis,
    spine: { lean, side, twist: body.twist ?? 0 }, head: { pitch: -.75 * lean + (head.pitch ?? 0), yaw: head.yaw ?? 0, tilt: -.6 * side + (head.tilt ?? 0) } }, morphs });
  return lean;
}

// Where every joint of a figure is, and all of them there again.
const jointsOf = human => [human.root, ...human.skeleton.bones].flatMap(joint => [...joint.position.toArray(), ...joint.quaternion.toArray(), ...joint.scale.toArray()]);
function putBack(human, joints) {
  [human.root, ...human.skeleton.bones].forEach((joint, k) => {
    joint.position.fromArray(joints, 10 * k);
    joint.quaternion.fromArray(joints, 10 * k + 3);
    joint.scale.fromArray(joints, 10 * k + 7);
  });
  human.root.updateMatrixWorld(true);
}

const armBones = (human, side) => human.skeleton.bones.filter(({ name }) => new RegExp('^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_.*' + side[0] + '$').test(name));

// Keep the signed elbow direction from the track. Blend the anatomical wrist
// angles from zero so the hand does not take a different half-turn on approach.
function aim(skeleton, side, position, pole, quaternion, weight, grip, support) {
  const { rig, request, setup, bodyAxes, collar, circle, bender, place, obstacles, orient } = armChain;
  const r = rig(skeleton), goal = request(r[side[0]], { position, quaternion });
  setup(r, [goal], false);
  goal.radius = .073 * goal.length;
  const axes = bodyAxes(r);
  const swivel = ({ centre, p, tangent }) => {
    const hint = pole.clone().sub(centre);
    return Math.atan2(hint.dot(tangent), hint.dot(p));
  };
  collar(goal, axes);
  for (let k = 0; k < 2; k++) {
    const c = circle(goal, position, axes);
    collar(goal, axes, bender(goal, c, axes, true)(swivel(c)));
  }
  const c = circle(goal, position, axes), angle = swivel(c), bend = bender(goal, c, axes, true)(angle);
  for (const key of ['roll', 'flex', 'deviation']) bend.w[key] *= weight;
  const answer = place(goal, { ...bend, angle, elbowFlex: c.elbowFlex }, obstacles(r, axes, {}));
  if (grip && quaternion && weight > 0) {
    // Keep the palm on the contact through the motion. Share the residual
    // twist with the forearm, then finish the wrist turn as the fingers close.
    const target = answer.quaternion.clone().slerp(quaternion, weight);
    const axis = answer.position.clone().sub(answer.elbow).normalize();
    // Let the palm rest more lightly if the cloth turns past a relaxed wrist, and
    // let go of what a wrist can't follow while the arm leaves.
    const finger = handModel(skeleton, side).palm.along.clone().applyQuaternion(target);
    const bend = finger.angleTo(axis), limit = (support ? 37 : 85) * degree;
    if (bend > limit) {
      const swing = new Quaternion().setFromUnitVectors(finger, axis);
      target.premultiply(new Quaternion().slerp(swing, 1 - limit / bend));
    }
    const delta = target.clone().multiply(answer.quaternion.clone().invert()), roll = v(delta.x, delta.y, delta.z).dot(axis);
    const twist = new Quaternion(axis.x * roll, axis.y * roll, axis.z * roll, delta.w).normalize();
    const { lower, hand } = goal.arm;
    orient(lower, new Quaternion().slerp(twist, .8).multiply(lower.getWorldQuaternion(new Quaternion())));
    orient(hand, target);
    answer.quaternion = target;
    answer.orientationError = target.angleTo(quaternion);
    answer.palmNormal.applyQuaternion(delta);
    answer.fingerDir.applyQuaternion(delta);
    answer.reached = answer.positionError <= .001 && answer.orientationError < 1e-5;
  }
  return answer;
}

// The hand of one arm from where it hangs over the path to its place.
function reach(plan, i, side, t, now, { pole: tried, guide = false, finish = false } = {}) {
  const { human } = plan.people[i], { skeleton, bones } = human, s = side[0], arm = plan.script[who[i]].arms[side], raise = arm.raise(t);
  if (raise <= 0) return;
  const list = armBones(human, side), hung = list.map(b => b.quaternion.clone()), anchor = sleeveAt(plan, i, side, t), lie = anchor || arm.held ? arm.lie(t) : 0;
  const gripAt = sampleGrip(plan.sleeveGrips?.[i][side], t / plan.duration);
  const base = now[i].hip.clone().setY(at(bones.thigh_l).add(at(bones.thigh_r)).multiplyScalar(.5).y), chest = turned(now[i].yaw, now[i].lean, 0, now[i].side);
  const position = base.clone().add(now[i].wrist[side]), pole = base.clone().add(now[i].elbow[side]);
  let turn;
  if (lie > 0) {
    const nominal = arm.held?.(plan, i, side, t);
    const near = arm.restOn && nominal && sampleGuide(plan.guide?.[side], t / plan.duration);
    if (near) {
      nominal.position.add(near.shift);
      nominal.turn.premultiply(near.turn);
    }
    const held = !anchor || guide ? nominal : place(plan, i, side, anchor), elbow = held.pole ?? nominal?.pole;
    if (arm.restOn && !guide && anchor) {
      // The wrist can move a little to close the grip. A larger adjustment
      // pulls the forearm away from the hand already holding it.
      const fraction = Math.min(1, (gripAt?.reach ?? .08) / held.position.distanceTo(nominal.position));
      held.position.lerp(nominal.position, 1 - fraction);
      held.turn = nominal.turn.slerp(held.turn, fraction);
    }
    if (gripAt && anchor && !guide) {
      const { human: partner } = plan.people[1 - i];
      const frame = sleeveFrame(partner, anchor.bone);
      const off = anchor.normal.clone().multiplyScalar(gripAt.lift).add(gripAt.adjust ?? v()), length = off.length();
      if (length) held.position.addScaledVector(off.transformDirection(frame), length);
    }
    position.lerp(held.position, lie);
    turn = held.turn;
    if (elbow) pole.lerp(elbow, lie);
    else pole.addScaledVector((tried ?? anchor.pole).clone().applyQuaternion(chest), lie);
  }
  const support = arm.restOn || plan.kind === 'embrace';
  const answer = aim(skeleton, side, position, pole, turn, lie, finish, support);
  const model = handModel(skeleton, side);
  const values = gripAt?.values ?? anchor?.values ?? arm.values ?? plan.values[i][side];
  // On its way a hand hangs as loose as it did beside the body.
  if (model.complete && values && lie > 0) {
    const from = model.hinges.map(h => hung[list.indexOf(h.bone)]);
    model.apply(values);
    model.hinges.forEach((h, k) => from[k] && h.bone.quaternion.copy(from[k].clone().slerp(h.bone.quaternion, lie)));
    syncHelpers(model.hinges);
  }
  if (raise < 1) list.forEach((b, k) => { if (!/^(thumb|index|middle|ring|pinky)/.test(b.name)) b.quaternion.copy(hung[k].clone().slerp(b.quaternion, raise)); });
  bones['clavicle_' + s].updateWorldMatrix(true, true);
  armChain.rig(skeleton).girdle.drive(side);
  return answer;
}

// The turn of a hand bone with its fingers along `dir` and its palm facing `palm`.
function handTurn({ human }, side, dir, palm) {
  const { along, normal } = handModel(human.skeleton, side).palm, basis = (a, n) => new Matrix4().makeBasis(v().crossVectors(a, n), a, n);
  return new Quaternion().setFromRotationMatrix(basis(dir, palm).multiply(basis(along, normal).transpose()));
}

// Adjust a curled hand to the skin it is going to hold. The field is read in
// the other person's joint frame and returned in the frame of the fingers.
function fitGrip(skin, wish, parts, into, { steps, initial = wish, reach = .035, margin = 0 }) {
  const p = v(), n = v(), back = into.clone().invert(), scale = back.getMaxScaleOnAxis(), cache = new Map();
  const distance = (points, k) => {
    p.fromArray(points, k).applyMatrix4(into);
    const known = cache.get(k);
    // Far from the sleeve a coarse answer does.
    if (known && known.point.distanceToSquared(p) < Math.max(.0015, .3 * known.gap) ** 2) {
      return { normal: known.normal, gap: (known.gap + n.copy(p).sub(known.point).dot(known.out)) * scale - margin };
    }
    let gap = reach, out = skin.model.palm.normal.clone().negate().transformDirection(into);
    for (const part of parts) {
      if (!nearest(part, p.x, p.y, p.z, reach)) continue;
      n.set(found.nx, found.ny, found.nz);
      let here = found.gap;
      if (here < -.002 && !inside(part, p.x, p.y, p.z, n, .065)) { here = -here; n.negate(); }
      if (here < gap) { gap = here; out = n.clone(); }
    }
    const normal = out.clone().transformDirection(back).toArray();
    cache.set(k, { point: p.clone(), gap, out, normal });
    return { normal, gap: gap * scale - margin };
  };
  const values = Float64Array.from(initial);
  relax(skin, values, wish, [], { steps, stride: .11, loose: 1.4, object: { distance, round: true, held: [0, 1, 2, 3, 4] } });
  return values;
}

function fitClasp(plan, clasp) {
  const models = plan.people.map(({ human }, i) => handModel(human.skeleton, i ? 'right' : 'left'));
  const skins = models.map(model => model.complete && handSkin(model.skeleton, model.side));
  if (skins.some(skin => !skin?.members.every(list => list.length))) return;
  const scales = models.map(({ hand }) => hand.matrixWorld.getMaxScaleOnAxis());
  const places = [clasp.back, clasp.place].map((matrix, i) => {
    const a = scales[i], b = 1 / scales[1 - i];
    return new Matrix4().makeScale(b, b, b).multiply(matrix).scale(v(a, a, a));
  });
  const want = models.map((model, i) => anglesOf(model, SHAPES.clasp, clasp.angles[i]));
  const wish = want.map((shape, i) => shape.map((angle, k) => MathUtils.lerp(clasp.angles[i][k], angle, .72)));
  const values = [...clasp.angles];
  // The quick arm search uses capsules. Once the wrists can reach, shape the
  // two hands together against the drawn skin, including both thumbs.
  for (const i of [1, 0, 1, 0, 1, 0]) {
    const other = skins[1 - i];
    poseSkin(other, values[1 - i]);
    values[i] = fitGrip(skins[i], wish[i], [surfaceOf(other.posed, other.corners)], places[i], { steps: 32, initial: values[i], margin: .002 });
  }
  clasp.angles = values;
}

// A few thousand points of a hand are checked over and over. Those that no
// lift can bring near the sleeve are left out.
const beside = (points, parts, scale) => points.filter(({ p }, k) => !(k % 3) && parts.some(part => nearest(part, p.x, p.y, p.z, .03 / scale)));

function sleeveContact(points, parts, out, scale) {
  const point = v(), normal = v();
  return lift => {
    let depth = 0, gap = .04 / scale, direction = null;
    for (const { p, palm } of points) {
      point.copy(p).addScaledVector(out, lift / scale);
      for (const part of parts) {
        if (!nearest(part, point.x, point.y, point.z, .04 / scale)) continue;
        const here = found.gap;
        if (palm) gap = Math.min(gap, Math.abs(here));
        if (here >= -depth) continue;
        if (inside(part, point.x, point.y, point.z, normal.set(found.nx, found.ny, found.nz), .08 / scale)) {
          depth = -here;
          direction = normal.clone();
        }
      }
    }
    return { depth: depth * scale, gap: gap * scale, direction };
  };
}

// The fingers can curl around a sleeve only when the palm reaches it.
// Seat the palm while keeping the edge of the hand out of the cloth.
function seatGrip(skin, parts, into, out, scale, used, fixed) {
  const point = v(), { along, radial, normal: facing } = skin.model.palm;
  const palm = new Set(skin.members.at(-1).filter(i => {
    point.fromArray(skin.rest, 3 * i);
    const far = point.dot(along);
    return far > .2 * skin.size && far < .85 * skin.size && Math.abs(point.dot(radial)) < .28 * skin.size && point.dot(facing) > 0;
  }));
  // The fingers close again afterwards, so they do not keep the palm off.
  const taken = skin.members.at(-1);
  const points = beside(taken.map(k => ({ p: v().fromArray(skin.posed, 3 * k).applyMatrix4(into), palm: palm.has(k) })), parts, scale);
  const contact = sleeveContact(points, parts, out, scale);
  const first = contact(0), cost = ({ depth, gap }, lift) => 20 * Math.max(0, depth - .003) + gap + .12 * Math.abs(lift);
  if (fixed || first.depth <= .003 && first.gap <= .004) return { lift: 0, ...first };
  const direction = first.depth > .003 ? 1 : -1, most = direction > 0 ? .024 - used : .018 + used;
  if (most <= 0) return { lift: 0, ...first };
  let best = { lift: 0, gap: first.gap, cost: cost(first, 0) };
  for (const distance of [...[.003, .006, .010, .015].filter(value => value < most), most]) {
    const lift = direction * distance, fit = contact(lift), score = cost(fit, lift);
    if (score < best.cost) best = { lift, gap: fit.gap, cost: score };
    if (fit.depth <= .0015 && fit.gap <= .0025) break;
  }
  return { lift: best.lift, gap: best.gap, depth: first.depth };
}

// Check the drawn skin after both wrists have settled. The folds around the
// knuckles can sit a little differently from the hand used to fit the curl. The
// outer edge of the palm goes with the bone below the little finger.
function seatDrawnGrip({ human, reader }, side, frame, parts, out, scale) {
  const hand = 'hand_' + side[0], roots = new RegExp(`^(index|middle|ring|pinky)_(01|metacarpal).*_${side[0]}$`);
  const names = human.skeleton.bones.map(b => b.name), points = [];
  for (const mesh of human.lod[0]) {
    if (!mesh.isSkinnedMesh || mesh.material.name !== 'Human_skin') continue;
    const all = reader.points(mesh, frame), { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let k = 0; k < skinIndex.count; k++) {
      const joint = names[skinIndex.getX(k)];
      if (skinWeight.getX(k) > .5 && (joint === hand || roots.test(joint))) points.push({ p: v().fromArray(all, 3 * k), palm: joint === hand });
    }
  }
  const near = beside(points, parts, scale), radial = sleeveContact(near, parts, out, scale), first = radial(0);
  let best = { shift: v(), depth: first.depth, gap: first.gap };
  if (first.depth <= .003 && first.gap > .006) for (const lift of [-.002, -.004, -.007, -.010, -.014]) {
    const trial = radial(lift);
    if (trial.depth > .004) break;
    if (trial.gap < best.gap) best = { shift: out.clone().multiplyScalar(lift), ...trial };
    if (best.gap <= .003) return best;
  }
  if (first.depth > .002) for (const direction of [out, first.direction, first.direction.clone().projectOnPlane(out).normalize()]) {
    if (!direction.lengthSq()) continue;
    const contact = sleeveContact(near, parts, direction, scale);
    for (const lift of [.002, .004, .006, .008, .012, .016, .021]) {
      const trial = contact(lift);
      if (trial.depth < best.depth && trial.gap <= Math.max(.0115, first.gap)) best = { shift: direction.clone().multiplyScalar(lift), depth: trial.depth };
      if (best.depth <= .0015) return best;
    }
  }
  return best;
}

// Skin and sleeves change shape together as the sitter stands. Measure the
// fingers at intervals and interpolate their angles between those poses: here
// at one of them, in the pose of that moment. With `last` only the hands of that
// person are seated, on the sleeves as they are now, and when they stay `still`
// only their fingers close again.
function sleeveGripsAt(plan, u, last, still = false) {
  const fixed = last !== undefined;
  return plan.people.map(({ human }, i) => Object.fromEntries(sides.map(side => {
    const previous = plan.sleeveGrips?.[i][side].find(row => row.u === u);
    if (fixed && i !== last) return [side, previous];
    const { human: partner, reader } = plan.people[1 - i], model = handModel(human.skeleton, side);
    const skin = model.complete && handSkin(model.skeleton, side);
    const anchor = sleeveAt(plan, i, side, u * plan.duration);
    if (!skin?.members.every(list => list.length) || !anchor) return [side, null];
    const suffix = anchor.bone.at(-1), arm = new RegExp(`^(upperarm|lowerarm).*_${suffix}$`);
    const omit = new Set(partner.skeleton.bones.map(b => b.name).filter(name => !arm.test(name)));
    const parts = reader.around(anchor.bone, v(), .24, omit, soft);
    if (!parts.length) return [side, null];
    const frame = reader.space(anchor.bone), into = frame.clone().multiply(model.hand.matrixWorld);
    const scale = partner.bones[anchor.bone].matrixWorld.getMaxScaleOnAxis();
    const out = anchor.normal.clone().transformDirection(sleeveFrame(partner, anchor.bone)).transformDirection(frame);
    const loose = anglesOf(model, i ? SHAPES.sleeve : { ...SHAPES.sleeve, thumb: SHAPES.round.thumb });
    const grip = into => {
      const values = Float64Array.from(loose), p = v();
      let free = 0;
      const gapAt = q => {
        p.copy(q).applyMatrix4(into);
        let gap = free = .06;
        for (const part of parts) {
          const met = nearest(part, p.x, p.y, p.z, .06 / scale);
          // Room is known in front of a face, and where none is in reach. Behind a
          // sheet and beside its rim a small step can change what the point meets.
          free = (met ? found.gap < 0 : found.face >= 0) ? 0 : Math.min(free, found.far * scale);
          if (met && trusted(part, p, scale)) gap = Math.min(gap, found.gap * scale);
        }
        return gap;
      };
      // How far the last point was from any face, and what a step of the skin is in the metres of the gap.
      wrapFingers(skin, values, Object.assign(gapAt, { free: () => free, size: scale * into.getMaxScaleOnAxis() }), 4);
      return values;
    };
    const values = previous?.values ?? grip(into);
    const used = previous?.lift ?? 0;
    if (fixed && previous) {
      if (still) return [side, { ...previous, values: grip(into) }];
      const drawn = seatDrawnGrip(plan.people[i], side, frame, parts, out, scale);
      // The sleeve on top follows the hand below part of the way.
      if (!i && drawn.depth !== undefined && drawn.shift.dot(out) > 0) drawn.shift.multiplyScalar(1.6);
      {
        const length = drawn.shift.length(), sleeve = sleeveFrame(partner, anchor.bone).invert();
        const seated = into.clone().setPosition(v().setFromMatrixPosition(into).addScaledVector(drawn.shift, 1 / scale));
        const adjust = drawn.shift.transformDirection(frame.clone().invert()).transformDirection(sleeve).multiplyScalar(length).add(previous.adjust ?? v());
        return [side, { ...previous, values: grip(seated), adjust }];
      }
    }
    if (previous) poseSkin(skin, values);
    const { lift, gap, depth } = seatGrip(skin, parts, into, out, scale, used, fixed);
    // The sitter can travel further from the guide when the palm would
    // otherwise hover or be drawn into the sleeve. Keep the shorter reach where it already seats.
    const oldReach = previous?.reach ?? .08;
    const miss = depth > .005 ? depth : gap - .007;
    const reach = i && !fixed && miss > .003 ? Math.min(.16, oldReach + 1.5 * miss) : oldReach;
    if (lift === 0 && (!previous || depth <= .003)) return [side, { u, values, lift: used, reach, adjust: previous?.adjust }];
    const position = v().setFromMatrixPosition(into).addScaledVector(out, lift / scale);
    const seated = grip(into.setPosition(position));
    return [side, { u, values: seated, lift: used + lift, reach, adjust: previous?.adjust }];
  })));
}

// A time that is on a row but for its last digit reads that row and the one before it.
function sleeveSpan(rows, u) {
  const next = rows.findIndex(row => row.u >= u - 1e-9);
  if (next <= 0) return [rows.at(next), rows.at(next), 0];
  const a = rows[next - 1], b = rows[next];
  return [a, b, (u - a.u) / (b.u - a.u)];
}

function sampleGrip(rows, u) {
  if (!rows?.length) return;
  const [a, b, f] = sleeveSpan(rows, u);
  if (a === b) return a;
  const adjust = (a.adjust?.clone() ?? v()).lerp(b.adjust ?? v(), f);
  return { values: a.values.map((angle, k) => MathUtils.lerp(angle, b.values[k], f)), lift: MathUtils.lerp(a.lift, b.lift, f), reach: MathUtils.lerp(a.reach, b.reach, f), adjust };
}

// A forearm can turn inside a wrap. Carry the grip along the sleeve's axis
// without turning the other person's wrist through the same pronation.
function sleeveFrame(human, bone) {
  const elbow = human.bones[bone], origin = at(elbow), wrist = at(human.bones['hand_' + bone.at(-1)]);
  const along = wrist.sub(origin).normalize(), forward = v(0, 0, 1).transformDirection(human.root.matrixWorld);
  const normal = Y.clone().applyQuaternion(new Quaternion().setFromUnitVectors(forward, along));
  const size = elbow.matrixWorld.getMaxScaleOnAxis();
  return new Matrix4().makeBasis(v().crossVectors(along, normal), along, normal).scale(v(size, size, size)).setPosition(origin);
}

function carrySleeve(human, anchor) {
  const matrix = human.bones[anchor.bone].matrixWorld, into = sleeveFrame(human, anchor.bone).invert();
  anchor.matrix.premultiply(matrix).premultiply(into);
  anchor.normal.transformDirection(matrix).transformDirection(into);
  anchor.sleeve = true;
  return anchor;
}

// The two arms hold each other, so a place on each sleeve would push both on and
// on. The sitter's arm goes ahead, the helper takes hold of it, and then the hand
// comes straight down on the sleeve below it. A few rounds bring the arm there:
// this is one of them at one moment, in the pose of that moment.
function sleevePathAt(plan, u) {
  const { a: { human: partner }, b: { human } } = Object.fromEntries(plan.people.map((person, i) => [who[i], person]));
  const t = u * plan.duration;
  return sides.map(side => {
    const anchor = plan.anchors[1][side];
    if (!anchor) return null;
    const arm = plan.script.b.arms[side], { hand, palm, bind } = handModel(human.skeleton, side), s = anchor.bone.at(-1);
    const elbow = at(partner.bones[anchor.bone]), line = at(partner.bones['hand_' + s]).sub(elbow), long = line.length();
    const centre = palm.along.clone().multiplyScalar(.75 * bind.middle_01.p.length()).applyMatrix4(hand.matrixWorld).sub(elbow);
    const share = clamp(centre.dot(line.normalize()) / long, .62, .85);
    // Follow the palm along the sleeve. Following it around the sleeve
    // as well would roll it farther inwards on every pass.
    const found = lay(plan, 1, side, { ...arm.restOn(plan, share), draft: true });
    const fit = found ? carrySleeve(partner, found) : anchor;
    const position = v(), turn = new Quaternion(), scale = v();
    fit.matrix.decompose(position, turn, scale);
    const end = place(plan, 1, side, fit), start = arm.held(plan, 1, side, t);
    return { u, position, turn, scale, normal: fit.normal, guide: { u, shift: end.position.sub(start.position), turn: end.turn.multiply(start.turn.invert()) } };
  });
}

// Four rounds for the path of the sitter's arms, then the grips: twice for all
// hands, five times for one person after the other, and once more for the fingers
// of each. A round reads what the round before it found at the same moment and
// at the one before. So each moment goes through all the rounds by itself, and
// the two bodies stand there once: only their arms go through the rounds.
function* fitSleeves(plan) {
  const lists = () => Object.fromEntries(sides.map(side => [side, []]));
  const paths = [0, 1, 2, 3].map(() => ({ sleevePath: lists(), guide: lists() }));
  const rounds = [[], [], [0], [1], [0], [1], [0], [0, true], [1, true]], grips = rounds.map(() => who.map(lists));
  for (const u of sleeveTimes) {
    const stood = {}, pose = ahead => poseClose(plan, u * plan.duration, ahead, stood);
    for (const [k, path] of paths.entries()) {
      Object.assign(plan, paths[k - 1] ?? { sleevePath: undefined, guide: undefined }, { sleeveGrips: undefined });
      pose(true);
      yield;
      sleevePathAt(plan, u).forEach((row, i) => {
        if (!row) return;
        path.sleevePath[sides[i]].push(row);
        path.guide[sides[i]].push(row.guide);
      });
      yield;
    }
    Object.assign(plan, paths[3]);
    for (const [r, [last, still]] of rounds.entries()) {
      plan.sleeveGrips = grips[r - 1];
      pose(false);
      yield;
      sleeveGripsAt(plan, u, last, still).forEach((hands, i) => sides.forEach(side => { if (hands[side]) grips[r][i][side].push(hands[side]); }));
      yield;
    }
  }
  plan.sleeveGrips = grips.at(-1);
}

function sampleGuide(rows, u) {
  if (!rows?.length) return;
  const [a, b, f] = sleeveSpan(rows, u);
  return { shift: a.shift.clone().lerp(b.shift, f), turn: a.turn.clone().slerp(b.turn, f) };
}

function sleeveAt(plan, i, side, t) {
  const anchor = plan.anchors[i][side], rows = i === 1 && plan.sleevePath?.[side];
  if (!rows?.length) return anchor;
  const [a, b, f] = sleeveSpan(rows, t / plan.duration);
  const matrix = new Matrix4().compose(a.position.clone().lerp(b.position, f), a.turn.clone().slerp(b.turn, f), a.scale.clone().lerp(b.scale, f));
  return { ...anchor, matrix, normal: a.normal.clone().lerp(b.normal, f).normalize() };
}

// Where a hand lies now: on the bone of the partner that it was measured on.
function place(plan, i, side, anchor = plan.anchors[i][side]) {
  const { bone, matrix, sleeve } = anchor, other = plan.people[1 - i].human;
  const frame = sleeve ? sleeveFrame(other, bone) : other.bones[bone].matrixWorld;
  const m = frame.clone().multiply(matrix), position = v(), turn = new Quaternion();
  m.decompose(position, turn, v());
  return { position, turn };
}

// --- Fitting to skin and clothes ---------------------------------------------

const armNames = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/, headNames = /^(neck|head|jaw|eye|tongue)/;
// Kinds of surface to read: what gives under a hand, or all that a hand does not lie flat on.
const soft = kind => kind === 'skin' || kind === 'cloth', noHair = kind => kind !== 'hair';
const named = (human, ...tests) => new Set(human.skeleton.bones.map(b => b.name).filter(name => tests.some(test => test.test(name))));

// How deep the spots of one trunk are in the other one after a move by `d`. Who
// was too far off to touch stays out of it until it has come that much closer.
function depth(parts, spots, d, clear) {
  let gap = clear;
  const p = v();
  for (const spot of spots) {
    p.copy(spot.at).add(d);
    if (spot.seen && p.distanceTo(spot.seen) < spot.free) continue;
    const reach = clear + .013;
    let free = reach;
    for (const part of parts) {
      if (nearest(part, p.x, p.y, p.z, reach) && found.gap < gap) gap = found.gap;
      free = Math.min(free, found.far);
    }
    spot.seen = p.clone();
    spot.free = free - clear;
  }
  return -gap;
}

// Move both along the line between them until their trunks touch by `press`.
function bringTogether(plan, t, press) {
  const [a, b] = plan.people, inA = a.reader.space('pelvis'), centre = p => at(p.human.bones.spine_03).applyMatrix4(p.reader.space('pelvis'));
  const partsA = a.reader.around('pelvis', centre(a), .42, named(a.human, armNames, headNames), noHair);
  const partsB = b.reader.around('pelvis', centre(b), .42, named(b.human, armNames, headNames), noHair);
  const turn = new Quaternion().setFromAxisAngle(Y, plan.at.yaw * degree), line = v(0, 0, 1).applyQuaternion(turn), toA = b.human.bones.pelvis.matrixWorld.clone().premultiply(inA);
  const spots = [], towards = line.clone().transformDirection(inA), scale = a.human.root.scale.x;
  for (const { vertices, points } of partsB) for (let k = 0; k < vertices.length; k += 5) spots.push(v().fromArray(points, 3 * vertices[k]).applyMatrix4(toA));
  const c = centre(b).applyMatrix4(toA), near = spots.filter(p => p.clone().sub(c).dot(towards) < .02).map(at => ({ at }));
  const clear = Math.max(.012, -press / scale + .002);
  const deep = s => depth(partsA, near, towards.clone().multiplyScalar(s / scale), clear) * scale;
  // From well apart to the first touch.
  let far = .1;
  while (far < .4 && deep(far) >= press) far += .1;
  while (far > -.3 && deep(far) < press) far -= .01;
  let lo = far, hi = far + .01;
  for (let k = 0; k < 7; k++) { const mid = (lo + hi) / 2; if (deep(mid) < press) hi = mid; else lo = mid; }
  return hi;
}

// How deep the thumb sits in the fingers or the palm of its own hand, from the
// middle of its second bone on, where the web ends. Less than `least` comes back as `least`.
function thumbInHand(skin, least = 0) {
  const { posed: P, members, model: { bind } } = skin;
  const free = skin.thumbEnd ??= (() => {
    const root = bind.thumb_02.p, along = bind.thumb_03.p.clone().sub(root), p = v();
    return members[0].filter(k => p.fromArray(skin.rest, 3 * k).sub(root).dot(along) > .5 * along.lengthSq());
  })();
  // A ball round each finger and round the palm. A point over 3 cm outside it has no skin of theirs that near.
  const balls = [1, 2, 3, 4, 5].map(digit => {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (const k of members[digit]) for (let c = 0; c < 3; c++) { const x = P[3 * k + c]; if (x < low[c]) low[c] = x; if (x > high[c]) high[c] = x; }
    const [x, y, z] = low.map((l, c) => (l + high[c]) / 2);
    let wide = 0;
    for (const k of members[digit]) wide = Math.max(wide, (P[3 * k] - x) ** 2 + (P[3 * k + 1] - y) ** 2 + (P[3 * k + 2] - z) ** 2);
    return [x, y, z, Math.sqrt(wide) + .030001];
  });
  const off = (k, x, y, z) => (P[3 * k] - x) ** 2 + (P[3 * k + 1] - y) ** 2 + (P[3 * k + 2] - z) ** 2;
  let deep = least;
  for (const point of free) {
    const x = P[3 * point], y = P[3 * point + 1], z = P[3 * point + 2];
    for (const digit of [1, 2, 3, 4, 5]) {
      const [bx, by, bz, reach] = balls[digit - 1], theirs = members[digit], floor = deep * deep;
      if ((bx - x) ** 2 + (by - y) ** 2 + (bz - z) ** 2 > reach * reach) continue;
      // The first skin within 3 cm says that the digit is near. Which skin is the nearest
      // matters only to a point inside the digit, and not once some is nearer than the deepest so far.
      let near = Infinity, n = 0;
      for (; n < theirs.length && near >= .03 ** 2 && near > floor; n++) near = Math.min(near, off(theirs[n], x, y, z));
      if (!(near > floor && near < .03 ** 2) || !encloses(skin, digit, x, y, z)) continue;
      for (; n < theirs.length && near > floor; n++) near = Math.min(near, off(theirs[n], x, y, z));
      if (near > floor) deep = Math.sqrt(near);
    }
  }
  return deep;
}

// Beside the open edge of a sheet a point can lie behind it and be inside of
// nothing. What `nearest` found there says nothing about a hand on the cloth.
const trusted = (part, p, scale) => found.gap * scale > -.005 || inside(part, p.x, p.y, p.z, v(found.nx, found.ny, found.nz), .1 / scale);

// Close the fingers on a back, a flank or an upper arm, each until its skin meets the
// cloth: first at the knuckle, then in the finger if its tip is still off.
function wrapFingers(skin, values, gapAt, lead = Infinity) {
  const p = v(), P = skin.posed;
  // A point that was clear of every face by some distance, and outside, is asked
  // again only when it has moved that far: until then it has met nothing.
  const asked = gapAt.free && new Float64Array(4 * P.length / 3);
  const gapOf = k => {
    const gap = gapAt(p.fromArray(P, 3 * k));
    if (asked) asked.set([P[3 * k], P[3 * k + 1], P[3 * k + 2], gap < 0 ? 0 : gapAt.free()], 4 * k);
    return gap;
  };
  // What is left of that room after its way since, if any is.
  const least = k => {
    if (!asked?.[4 * k + 3]) return -Infinity;
    const left = asked[4 * k + 3] - gapAt.size * Math.hypot(P[3 * k] - asked[4 * k], P[3 * k + 1] - asked[4 * k + 1], P[3 * k + 2] - asked[4 * k + 2]);
    return left > 0 ? left : -Infinity;
  };
  const under = (k, limit) => !(least(k) >= limit) && gapOf(k) < limit;
  const list = FINGERS.map((digit, d) => {
    const [mcp, pip, dip] = ['mcp', 'pip', 'dip'].map(control => skin.model.find[digit + '.' + control].index);
    const members = skin.members[d + 1].filter((_, k) => !(k % (lead < Infinity ? 3 : 6))), tip = patch(skin, digit + '.distal.pad');
    return { mcp, pip, dip, members, tip };
  });
  // On a sleeve the fingers close as a row: once one of them has found the cloth,
  // the others go only a few steps further. On a trunk each finds its own way.
  const row = (most, ahead, move, done) => {
    let end = most, going = list;
    for (let k = 0; k < end; k++) {
      poseSkin(skin, values);
      const next = going.filter(finger => !done(finger));
      if (next.length < going.length) end = Math.min(end, k + ahead);
      going = next;
      if (!going.length || k >= end) break;
      going.forEach(move);
    }
    poseSkin(skin, values);
  };
  // Under an arm that weighs on the hand the fingers have to open further first.
  // They stop as they touch, for the last step would press them in.
  const [steps, touch] = lead < Infinity ? [12, .0035] : [8, .0005];
  list.forEach(({ mcp }) => { values[mcp] -= 3 * steps * degree; });
  row(steps + 12, lead + 1, ({ mcp }) => { values[mcp] += 3 * degree; }, ({ members }) => members.some(k => under(k, touch)));
  row(14, lead, ({ pip, dip }) => { values[pip] += 4 * degree; values[dip] += 2 * degree; }, ({ tip, members }) => gapAt(patchPoint(skin, tip)) <= .003 || lead < Infinity && members.some(k => under(k, -.001)));
  // Under an arm the last step can press a finger in. Such a finger opens again a little.
  if (lead < Infinity) for (const [d, { mcp }] of list.entries()) for (let k = 0; k < 8; k++) {
    if (!skin.members[d + 1].some(i => under(i, -.002))) break;
    values[mcp] -= degree;
    poseSkin(skin, values);
  }
  // The thumb closes or gives way until it lies on the cloth and not in it. It
  // must not get clear of the cloth through its own hand.
  const thumb = skin.members[0].filter((_, k) => !(k % 6)), { low, high } = Object.fromEntries(['low', 'high'].map(name => [name, skin.model.angles.map(angle => angle[name])]));
  const find = control => skin.model.find['thumb.' + control].index;
  // The search comes by the same place of the thumb more than once, and knows it then.
  const tried = new Map();
  const offOf = (limit = Infinity) => {
    const place = ['abduct', 'flex', 'mcp'].map(control => values[find(control)]).join();
    let known = tried.get(place);
    const fresh = !known;
    if (fresh) {
      poseSkin(skin, values);
      // The nearest point of the thumb: one that cannot be nearer than the nearest so far is not asked.
      let near = Infinity;
      for (const k of thumb) if (!(least(k) >= near)) near = Math.min(near, gapOf(k));
      tried.set(place, known = { off: Math.abs(near - .001) });
    }
    if (known.off >= limit) return known.off;
    if (known.inHand === undefined) {
      if (!fresh) poseSkin(skin, values);
      known.inHand = thumbInHand(skin, .001);
    }
    return known.off + 20 * Math.max(0, known.inHand - .001);
  };
  let off = offOf();
  // Small steps do not lead out of a thick arm.
  if (lead < Infinity && off > .01) {
    let best = null;
    for (const abduct of [20, 35, 50, 65]) for (const flex of [-15, 4, 25]) {
      values[find('abduct')] = clamp(abduct * degree, low[find('abduct')], high[find('abduct')]);
      values[find('flex')] = clamp(flex * degree, low[find('flex')], high[find('flex')]);
      const now = offOf(best?.off);
      if (now < (best?.off ?? Infinity)) best = { off: now, values: Float64Array.from(values) };
    }
    values.set(best.values);
    off = best.off;
  }
  for (let k = 0; k < 16 && off > .002; k++) {
    let best = null;
    for (const index of ['abduct', 'flex', 'mcp'].map(find)) for (const step of [-4, 4]) {
      const before = values[index];
      values[index] = clamp(before + step * degree, low[index], high[index]);
      const now = offOf(best?.off ?? off);
      if (now < (best?.off ?? off)) best = { off: now, index, value: values[index] };
      values[index] = before;
    }
    if (!best) break;
    values[best.index] = best.value;
    off = best.off;
  }
  poseSkin(skin, values);
}

// How far the ball of the thumb gives before the rest of the palm rests on something.
const BALL = .005;
// How much of the skin at a vertex goes with the joints of a name.
const shareOn = ({ skinIndex, skinWeight }, { skeleton }, test) => {
  const mine = skeleton.bones.map(bone => test.test(bone.name));
  return i => [0, 1, 2, 3].reduce((sum, k) => sum + (mine[skinIndex.getComponent(i, k)] ? skinWeight.getComponent(i, k) : 0), 0);
};
// Lay a palm on the partner. The spot is a ray from inside the partner's trunk.
function lay(plan, i, side, { bone, from, out, fingers, skip = [armNames, headNames], only, press = .001, wide = .19, fixed, shape = 'ease', draft }) {
  const me = plan.people[i], other = plan.people[1 - i], { skeleton } = me.human, model = handModel(skeleton, side);
  const into = other.reader.space(bone), back = into.clone().invert(), scale = v().setFromMatrixScale(back).x;
  const omit = only ? new Set(other.human.skeleton.bones.map(b => b.name).filter(name => !only.test(name))) : named(other.human, ...skip);
  const parts = other.reader.around(bone, from.clone().applyMatrix4(into), wide, omit, noHair);
  const outside = out.clone().transformDirection(into);
  // Nearest cloth or skin to a point of the world: how far off, where and which way out.
  const surface = (p, limit = .09) => {
    const q = p.clone().applyMatrix4(into);
    let best = null;
    // A waistband under the shirt also has an inner side, which says nothing here.
    for (const part of parts) if (nearest(part, q.x, q.y, q.z, limit) && (!best || found.gap < best.gap) && (shape === 'round' || outside.x * found.nx + outside.y * found.ny + outside.z * found.nz > -.2)) {
      if (trusted(part, q, scale)) best = { gap: found.gap, point: v(found.x, found.y, found.z), normal: v(found.nx, found.ny, found.nz) };
    }
    return best && { gap: best.gap * scale, point: best.point.applyMatrix4(back), normal: best.normal.transformDirection(back) };
  };
  // The same for one of many points that hardly move from one round to the next:
  // within 4 mm of where it was asked, its surface counts as flat.
  const known = new Map(), nearby = (k, p, limit) => {
    const last = known.get(k), moved = last ? p.distanceTo(last.p) : Infinity;
    if (last?.hit && moved < .004) return { gap: last.hit.gap + p.clone().sub(last.p).dot(last.hit.normal), normal: last.hit.normal.clone() };
    if (last && !last.hit && moved < last.limit - .008) return null;
    const hit = surface(p, limit);
    known.set(k, { p: p.clone(), hit, limit });
    return hit && { gap: hit.gap, normal: hit.normal.clone() };
  };
  // From outside inwards until the cloth is there.
  let spot = fixed && { point: from.clone(), normal: out.clone() };
  for (let far = .3; far > 0 && !spot; far -= .01) {
    const hit = surface(from.clone().addScaledVector(out, far), .025);
    if (hit && hit.normal.dot(out) > .3) spot = hit;
  }
  if (!spot) return null;
  const dir = fingers.clone(), normal = spot.normal.clone(), across = v();
  // A single face can belong to a fold, so the palm takes the slope of the cloth
  // all over its area. Round an arm that area is narrower.
  const spread = shape === 'round' ? [[.025, 0], [-.025, 0], [0, .035], [0, -.035], [0, .018], [0, -.018], [0, 0]] : [[.05, 0], [-.05, 0], [0, .035], [0, -.035], [0, 0]];
  for (let k = fixed ? 2 : 0; k < 2; k++) {
    dir.addScaledVector(normal, -dir.dot(normal)).normalize();
    across.crossVectors(normal, dir);
    const around = spread.map(([u, w]) => surface(spot.point.clone().addScaledVector(dir, u).addScaledVector(across, w).addScaledVector(normal, .02), .06)).filter(Boolean);
    normal.set(0, 0, 0);
    around.forEach(hit => normal.add(hit.normal));
    normal.normalize();
  }
  dir.addScaledVector(normal, -dir.dot(normal)).normalize();
  const palm = normal.clone().negate();
  const turn = handTurn(me, side, dir, palm), size = v().setFromMatrixScale(me.human.bones['hand_' + side[0]].matrixWorld).x;
  const skin = handSkin(skeleton, side), long = model.bind.middle_01.p.length() * size;
  // The flat hand itself: skin of the palm in the frame of the hand bone. The
  // root of the ball of the thumb lies on it too, and gives.
  const own = me.reader.around('hand_' + side[0], v(), .14, named(me.human, /^(thumb_0[23]|index|middle|ring|pinky)_/), kind => kind === 'skin'), pads = [], give = [];
  for (const { mesh, vertices, points } of own) {
    const cover = coverOf(mesh.geometry), ball = shareOn(cover, mesh, /^thumb_/), carried = shareOn(mesh.geometry.attributes, mesh, /^hand_/);
    for (const k of vertices.filter((_, n) => n % 2)) {
      const p = v().fromArray(points, 3 * k), far = p.dot(model.palm.along) * size, soft = ball(k) > .5;
      if (soft && carried(k) <= .5 || p.dot(model.palm.normal) <= 0 || far <= .015 || far >= long + .01) continue;
      pads.push(p.multiplyScalar(size).applyQuaternion(turn));
      give.push(soft ? BALL : 0);
    }
  }
  const wrist = fixed ? fixed.position.clone() : spot.point.clone().addScaledVector(dir, -.75 * long).addScaledVector(normal, .06);
  const palmGap = fixed ? Math.min(...pads.map((p, n) => (surface(p.clone().add(wrist), .03)?.gap ?? .03) + give[n])) : 0;
  for (let k = fixed ? 4 : 0; k < 4; k++) {
    let gap = k ? .03 : .07;
    for (const [n, p] of pads.entries()) { const hit = nearby('palm' + n, p.clone().add(wrist), Math.max(.012, gap)); if (hit) gap = Math.min(gap, hit.gap + give[n]); }
    wrist.addScaledVector(normal, -gap - press);
  }
  let values = null, digitGap = .022, thumbGap = .022;
  // A thick sleeve can hold the palm a little off. The fingers still reach the
  // cloth, but only those of a palm that lies on it say where the hand has to go.
  if (skin && model.complete && !draft && palmGap <= .016) {
    const want = anglesOf(model, SHAPES[shape]), inverse = turn.clone().invert(), p = v();
    values = Float64Array.from(want);
    poseSkin(skin, values);
    const place = q => q.multiplyScalar(size).applyQuaternion(turn).add(wrist);
    if (shape !== 'round') wrapFingers(skin, values, q => surface(place(q), .06)?.gap ?? .06);
    else relax(skin, values, want, [], { steps: 40, stride: .08, loose: .65, object: { round: true, held: [0, 1, 2, 3, 4], distance: (P, k) => {
      const hit = nearby(k, place(p.fromArray(P, k)), .022);
      return hit ? { gap: hit.gap / size, normal: hit.normal.applyQuaternion(inverse).toArray() } : { gap: .022 / size, normal: normal.clone().applyQuaternion(inverse).toArray() };
    } } });
    values = [...values];
    if (fixed && palmGap <= .008) for (const [d, members] of skin.members.slice(0, 5).entries()) for (const k of members) {
      p.fromArray(skin.posed, 3 * k).multiplyScalar(size).applyQuaternion(turn).add(wrist);
      const { gap = .022 } = nearby(3 * k, p, .022) ?? {};
      if (d) digitGap = Math.min(digitGap, gap);
      else thumbGap = Math.min(thumbGap, gap);
    }
  }
  return { bone, matrix: new Matrix4().compose(wrist, turn, v(1, 1, 1)).premultiply(into), normal: normal.clone().transformDirection(into), shape, skip, only, values, pole: v(), palmGap, digitGap, thumbGap };
}

// Fit pads over the shoulder and wrist angles the arm can actually reach.
function fitPads(plan, i, side, contact) {
  const { human } = plan.people[i], { palm, hand } = handModel(human.skeleton, side);
  const position = at(hand), turn = hand.getWorldQuaternion(new Quaternion()), fingers = palm.along.clone().applyQuaternion(turn);
  const out = palm.normal.clone().applyQuaternion(turn).negate();
  const from = position.clone().addScaledVector(fingers, .06);
  return lay(plan, i, side, { ...contact, from, out, fingers, fixed: { position } });
}

// Measure the centre line of each sleeve against the actual worn trunk.
function sleeveDepth(sleeves, side, { into, parts, scale }) {
  let deep = 0;
  for (const { side: sleeve, bone, a, b, radius } of sleeves) {
    if (sleeve !== side) continue;
    const matrix = into.clone().multiply(bone.matrixWorld);
    for (const u of [.3, .5, .7, .9]) {
      const p = a.clone().lerp(b, u).applyMatrix4(matrix);
      let gap = .10 / scale;
      for (const part of parts) {
        if (nearest(part, p.x, p.y, p.z, Math.abs(gap))) gap = found.gap;
      }
      deep = Math.max(deep, radius - gap * scale);
    }
  }
  return deep;
}

function wornTrunks(people) {
  return people.map(({ human }) => {
    const surface = createSurfaceReader(human);
    return { into: surface.space('spine_03'),
      parts: surface.around('spine_03', v(), .48, named(human, armNames, headNames), noHair),
      scale: human.root.scale.x };
  });
}

// A capsule steers the elbow quickly. Check the last few degrees of swivel
// against the drawn surfaces where it found very little clearance.
function* fitDanceElbows(plan, t, now) {
  const pose = (time = t) => evaluateClosePose(plan, time);
  const times = [t, .49 * plan.duration, .525 * plan.duration];
  // One reader of each dancer for both elbows: asked again in the same pose, it has its points.
  const readers = plan.people.map(({ human }) => createSurfaceReader(human));
  const arms = ['right', 'left'].flatMap((side, i) => {
    const anchor = plan.anchors[i][side], { human, reader } = plan.people[i], s = side[0];
    if (!anchor) return [];
    const arm = new RegExp(`^(upperarm|lowerarm).*_${s}$`), names = human.skeleton.bones.map(b => arm.test(b.name));
    const meshes = human.lod[0].filter(mesh => mesh.isSkinnedMesh && mesh.material.name === 'Human_skin').map(mesh => {
      const { skinIndex, skinWeight } = mesh.geometry.attributes, points = [];
      for (let k = 0; k < skinIndex.count; k += 4) if (skinWeight.getX(k) > .5 && names[skinIndex.getX(k)]) points.push(k);
      return { mesh, points };
    });
    if (!meshes.some(({ points }) => points.length)) return [];
    const sheets = plan.people.map(({ human }, j) => () => {
      const parts = readers[j].around('spine_03', v(), .72, j === i ? named(human, armNames, headNames) : new Set(), soft);
      return { into: readers[j].space('spine_03'), parts, scale: human.root.scale.x };
    });
    // How deep the elbow is, if deeper than `least`.
    const measure = least => {
      const shoulder = at(human.bones['upperarm_' + s]), line = at(human.bones['lowerarm_' + s]).sub(shoulder);
      const p = v(), q = v(), n = v(), world = new Matrix4();
      const fields = sheets.map(read => read());
      let depth = least;
      for (const { mesh, points } of meshes) {
        const skin = reader.points(mesh, world);
        for (const k of points) {
          p.fromArray(skin, 3 * k);
          if (q.copy(p).sub(shoulder).dot(line) <= .38 * line.lengthSq()) continue;
          for (const { into, parts, scale } of fields) {
            q.copy(p).applyMatrix4(into);
            for (const part of parts) {
              if (!nearest(part, q.x, q.y, q.z, .05 / scale) || -found.gap * scale <= depth) continue;
              const gap = found.gap;
              if (inside(part, q.x, q.y, q.z, n.set(found.nx, found.ny, found.nz), .1 / scale)) depth = -gap * scale;
            }
          }
        }
      }
      return depth;
    };
    return [{ i, side, s, anchor, human, measure }];
  });
  // How deep each of these elbows is in somebody at the three moments, and what the arms pay for it.
  // Both only grow from moment to moment: where `lost` says that they are too much already, nothing comes back.
  const assess = function* (list, lost = () => false) {
    const seen = list.map(() => ({ depth: 0, effort: 0 }));
    if (lost(0)) return null;
    for (const time of times) {
      const shown = pose(time);
      yield;
      const miss = Math.max(shown.a.hands.right.positionError, shown.b.hands.left.positionError);
      for (const [n, { i, side, measure }] of list.entries()) {
        const { elbow, shoulder } = shown[who[i]].hands[side], so = seen[n];
        so.effort = Math.max(so.effort, 4 * Math.max(0, miss - .01) + Math.max(0, elbow.y - shoulder.y + .05));
        if (lost(so.depth + so.effort)) return null;
        so.depth = measure(so.depth);
        yield;
        if (lost(so.depth + so.effort)) return null;
      }
    }
    return seen.map(({ depth, effort }) => ({ depth, cost: depth + effort }));
  };
  // Both elbows are looked at in the same three poses, as long as neither has moved since.
  for (let seen; arms.length;) {
    seen ??= yield* assess(arms);
    const arm = arms.shift(), first = seen.shift(), { i, side, s, anchor, human } = arm, pole = anchor.pole;
    anchor.deep = first.depth;
    if (first.depth <= .013) continue;
    pose();
    const { hip, yaw, lean, side: sway, elbow } = now[i], { bones } = human;
    const chest = turned(yaw, lean, 0, sway), back = chest.clone().invert();
    const base = hip.clone().setY(.5 * (at(bones.thigh_l).y + at(bones.thigh_r).y));
    const shoulder = at(bones['upperarm_' + s]), axis = at(bones['hand_' + s]).sub(shoulder).normalize();
    const radial = base.add(elbow[side]).add(pole.clone().applyQuaternion(chest)).sub(shoulder).projectOnPlane(axis);
    let best = { pole, ...first };
    for (const angle of [-7, 7, -16, 16, -28, 28, -43, 43, -63, 63]) {
      anchor.pole = pole.clone().add(radial.clone().applyAxisAngle(axis, angle * degree).sub(radial).applyQuaternion(back));
      const turn = .00002 * Math.abs(angle), [{ depth, cost: strain }] = (yield* assess([arm], paid => paid + turn >= best.cost)) ?? [{}];
      if (strain + turn < best.cost) best = { pole: anchor.pole, depth, cost: strain + turn };
    }
    anchor.pole = best.pole;
    anchor.deep = best.depth;
    seen = null;
  }
  pose();
}

// Swing the elbow round the line from shoulder to wrist until the arm is clear
// of the partner, as near as possible to where the mesh has it.
function clearElbow(plan, i, side, t, now, hung) {
  const me = plan.people[i], other = plan.people[1 - i], { bones } = me.human, s = side[0], list = armBones(me.human, side);
  const { on } = plan.script[who[i]].arms[side];
  const solids = (person, skip) => bodyCapsules(person.human)
    .filter(c => ['upper_arm', 'forearm', 'head', 'neck'].includes(c.part) && !skip(c))
    .map(c => ({ a: v(...c.a), end: v(...c.b), radius: c.radius }));
  const outline = other.envelope.read(solids(other, c => c.side === on.arm && c.part === 'forearm' && plan.kind === 'assisted_rise'));
  const own = me.envelope.read(solids(me, c => c.side === side), 1, { legs: false });
  const { radii } = me.envelope, n = v(), chest = turned(now[i].yaw, now[i].lean, 0, now[i].side).invert();
  const base = now[i].hip.clone().setY(at(bones.thigh_l).add(at(bones.thigh_r)).multiplyScalar(.5).y), from = base.add(now[i].elbow[side]);
  const goal = place(plan, i, side).position, start = at(bones['upperarm_' + s]), axis = goal.clone().sub(start).normalize(), foot = start.clone().addScaledVector(axis, from.clone().sub(start).dot(axis));
  // An arm over a shoulder rests on it and does not stand up beside the ear.
  const ceiling = on.over === undefined ? Infinity : at(other.human.bones['upperarm_' + (s === 'l' ? 'r' : 'l')]).y + on.over;
  let best = null;
  const tryElbow = k => {
    const angle = 10 * k * degree, pole = from.clone().sub(foot).applyAxisAngle(axis, angle).multiplyScalar(1.5).add(foot).sub(from).applyQuaternion(chest);
    list.forEach((b, j) => b.quaternion.copy(hung[j]));
    bones['clavicle_' + s].updateWorldMatrix(true, true);
    const { pronation, wristFlex, wristDeviation, positionError, orientationError } = reach(plan, i, side, t, now, { pole });
    const [shoulder, elbow, wrist] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => at(bones[name + s]));
    let cost = .0002 * k * k + .02 * Math.max(0, Math.abs(pronation) - 1.2) + .15 * Math.max(0, Math.hypot(wristFlex, wristDeviation) - .35) + positionError + .3 * orientationError + .8 * Math.max(0, elbow.y - shoulder.y - .1) + 1.5 * Math.max(0, elbow.y - ceiling), deep = 0;
    const wide = elbow.clone().sub(shoulder).dot(v(s === 'l' ? 1 : -1, 0, 0).applyQuaternion(chest.clone().invert()));
    if (plan.kind === 'embrace') cost += 2.8 * Math.max(0, elbow.y - shoulder.y + .17) + .8 * Math.max(0, wide - .085);
    // Who lifts holds from outside: the elbows stay near the ribs, with room beside a broad trunk.
    if (plan.kind === 'assisted_rise') cost += 6 * Math.max(0, .08 - wide, wide - .13);
    // The arm of the leader goes below the one of the follower that lies on it.
    const low = shoulder.y - elbow.y;
    if (plan.kind === 'dance_hold') cost += 4 * (i ? Math.max(0, 3 * (.05 - low), low - .14) : Math.max(0, .15 - low));
    for (const [a, b, r, list] of [[shoulder, elbow, radii[s].upper, [.45, .6, .8, 1]], [elbow, wrist, radii[s].lower, [.15, .3, .45, .6, .75, .9]]]) for (const u of list) {
      const p = a.clone().lerp(b, u), thick = own.scale * r[Math.min(4, Math.floor(5 * u))], into = thick - other.envelope.distance(outline, p, n);
      const self = u > .5 || r === radii[s].lower ? thick - me.envelope.distance(own, p, n) : 0;
      deep = Math.max(deep, into, self);
      cost += 1.5 * Math.max(0, into, self);
    }
    if (plan.trunks) deep = Math.max(deep, sleeveDepth(me.sleeves, side, plan.trunks[1 - i]));
    cost += 36 * Math.max(0, deep - .009);
    if (!best || cost < best.cost) best = { k, cost, pole, deep, along: wrist.clone().sub(elbow).normalize() };
  };
  // A near quarter-turn can clear the ribs while leaning forward but pull
  // the helper's elbow into them as the torso straightens under the grip.
  const sweep = plan.kind === 'dance_hold' ? 12 : plan.kind === 'assisted_rise' ? 6 : 9;
  for (let k = -sweep; k <= sweep; k++) tryElbow(k);
  const coarse = best.k;
  for (const step of [-.75, -.5, -.25, .25, .5, .75]) tryElbow(coarse + step);
  // The next arm finds this one where it will be.
  list.forEach((b, j) => b.quaternion.copy(hung[j]));
  bones['clavicle_' + s].updateWorldMatrix(true, true);
  reach(plan, i, side, t, now, { pole: best.pole });
  return best;
}

/**
 * Plan a contact of two assembled adults.
 * kind: 'embrace', 'dance_hold' or 'assisted_rise'
 * at: { x, z, yaw }, the middle between them, and where `a` faces, in degrees to the left
 * duration: seconds. seed: which small differences of timing the two have.
 * press: metres that chests give in a hug.
 */
export const planClosePose = (a, b, options = {}) => finish(planning(a, b, options));

/**
 * The same plan, made between the frames of a page for up to `budget` milliseconds
 * at a time. A step is one hand laid or one body posed, so most steps take about a
 * hundredth of a second and a body in its clothes a tenth and more. The two people
 * take up one pose after the other meanwhile: keep them out of sight until this
 * resolves to the plan. Rejects with the reason of `signal` when that is aborted.
 */
export const prepareClosePose = (a, b, { signal, budget, wait, ...options } = {}) => inTurn(planning(a, b, options), { signal, budget, wait });

function* planning(a, b, options) {
  const names = ['kind', 'at', 'duration', 'seed', 'press', 'seatHeight'];
  checkObjectOptions(options, names);
  for (const human of [a, b]) if (!human?.setPose || !human.skeleton) throw new TypeError('Expected two people of assembleHuman');
  if (a === b) throw new TypeError('Expected two different people');
  const { kind = 'embrace', at: spot = {}, seed = 0, press = .006, seatHeight } = options;
  if (!Object.hasOwn(closeScripts, kind)) throw new RangeError(`Unknown kind ${kind}. Expected ${Object.keys(closeScripts).join(', ')}`);
  checkObjectOptions(spot, ['x', 'z', 'yaw']);
  const { x = 0, z = 0, yaw = 0 } = spot, { duration = closeScripts[kind].duration } = options;
  for (const [name, value] of Object.entries({ x, z, yaw, seed, duration, press })) if (!Number.isFinite(value)) throw new TypeError(`Expected ${name} as a finite number`);
  if (seatHeight !== undefined && !Number.isFinite(seatHeight)) throw new TypeError('Expected seatHeight as a finite number');
  const { least, most } = closeScripts[kind];
  if (!(duration >= least && duration <= most)) throw new RangeError(`Expected a duration from ${least} to ${most} seconds for ${kind}`);
  if (!(press >= 0 && press <= .02)) throw new RangeError('Expected press from 0 to .02 metres');
  for (const human of [a, b]) adultsOnly(human, 'Close poses');
  const people = [];
  for (const human of [a, b]) {
    people.push(measure(human));
    yield;
  }
  const H = (people[0].height + people[1].height) / 2;
  const script = closeScripts[kind].write({ duration, seed, heights: people.map(p => p.height / H), H, people, seatHeight });
  const count = Math.ceil(duration / .1), track = { step: duration / count, rows: [] };
  for (let k = 0; k <= count; k++) {
    track.rows.push(carry(script, people, duration * k / count, H));
    yield;
  }
  const plan = { kind, duration, at: { x, z, yaw }, people, script, track, shift: [v(), v()], anchors: [{}, {}], values: [{}, {}], height: H };
  // The bodies at the moment of contact. One that is asked to stand as it stands
  // already takes its arms back and keeps the rest, clothes and all.
  const t = script.contact, stood = [], bodies = function* () {
    const now = read(plan, t);
    for (const [i, person] of people.entries()) {
      const as = JSON.stringify(now[i]), { human } = person;
      if (stood[i]?.as === as) {
        putBack(human, stood[i].joints);
        drapes.get(human.skeleton)?.sleeves();
      } else {
        stand(person, now[i], t);
        stood[i] = { as, joints: jointsOf(human) };
      }
      yield;
    }
    return now;
  };
  script.prepare?.(plan, handTurn);
  let now = yield* bodies();
  if (script.touching || script.near !== undefined) {
    // Keep room for the dancers' frame, but let the leader reach the back.
    const free = bringTogether(plan, t, script.touching ? press : -script.near), closer = (script.touching ? free : Math.max(-.11, free)) / 2;
    plan.shift = [v(0, 0, -closer), v(0, 0, closer)];
    yield;
    now = yield* bodies();
  }
  if (kind !== 'assisted_rise') plan.trunks = wornTrunks(people);

  // Each hand on its place, then each elbow.
  const settle = (i, side, { out = 1, spot, along, draft } = {}) => {
    const { on } = script[who[i]].arms[side];
    if (!on) return;
    if (on.world) {
      reach(plan, 1 - i, on.arm, t, now);
      const partner = people[1 - i].human;
      drapes.get(partner.skeleton)?.sleeves();
      partner.root.updateMatrixWorld(true);
      plan.anchors[i][side] = lay(plan, i, side, on.world(plan, i));
      return;
    }
    const other = people[1 - i], { bones } = other.human, turn = turned(now[1 - i].yaw, now[1 - i].lean, 0, now[1 - i].side), hip = at(bones.thigh_l).add(at(bones.thigh_r)).multiplyScalar(.5);
    const lie = spot?.out ? spot : { ...on, from: spot ?? on.from }, [left, up, front] = lie.from, from = v(out * left * other.wide, up * other.trunk, front * other.trunk).applyQuaternion(turn).add(hip);
    const point = v(...lie.fingers).normalize().applyQuaternion(turn);
    const acrossBack = on.bone === 'spine_02' || kind === 'dance_hold';
    const fingers = along && !acrossBack ? along : along && along.dot(point) > .3 ? point.lerp(along, .55) : point;
    plan.anchors[i][side] = lay(plan, i, side, { bone: on.bone, from, out: v(...lie.out).normalize().applyQuaternion(turn), fingers, press: on.press, shape: on.shape, draft });
  };
  for (const i of [0, 1]) for (const side of sides) {
    settle(i, side);
    yield;
  }
  now = yield* bodies();
  const hung = people.map(({ human }) => Object.fromEntries(sides.map(side => [side, armBones(human, side).map(b => b.quaternion.clone())])));
  // How far a wrist is from the turn it was asked for, and how much it bends.
  yield* script.settle?.(plan, (i, side) => {
    armBones(people[i].human, side).forEach((b, k) => b.quaternion.copy(hung[i][side][k]));
    people[i].human.bones['clavicle_' + side[0]].updateWorldMatrix(true, true);
    const { orientationError, positionError, wristFlex, wristDeviation, pronation, clearance, elbow, shoulder } = reach(plan, i, side, t, now);
    return 2 * orientationError + 10 * positionError + .45 * (wristFlex ** 2 + 2 * wristDeviation ** 2) + .04 * pronation ** 2
      + 4 * Math.max(0, -.008 - clearance) + 3 * Math.max(0, elbow.y - shoulder.y + .04)
      + .5 * Math.abs(elbow.y - shoulder.y + .095);
  }, clasp => fitClasp(plan, clasp)) ?? [];
  now = yield* bodies();
  (script.order ?? [0, 1]).forEach(i => sides.forEach(side => reach(plan, i, side, t, now)));
  for (let pass = 0; pass < 2; pass++) for (const i of [0, 1]) for (const side of sides) {
    if (!plan.anchors[i][side]) continue;
    const { spots, world } = script[who[i]].arms[side].on;
    // The arm that this hand lies on has turned since its place was chosen.
    if (world && kind === 'dance_hold') {
      armBones(people[i].human, side).forEach((b, k) => b.quaternion.copy(hung[i][side][k]));
      settle(i, side);
    }
    // A hand lies where its arm ends by itself: each spot is tried with the
    // fingers going on from the forearm, and the easiest arm is kept.
    if (spots) {
      let kept = null;
      for (const spot of spots) {
        let along;
        for (let round = 0; round < (spot.out ? 1 : 2); round++) {
          settle(i, side, { spot, along, draft: true });
          yield;
          if (!plan.anchors[i][side]) break;
          const tried = clearElbow(plan, i, side, t, now, hung[i][side]);
          yield;
          const cost = tried.cost + .002 * (spot.angle ?? 0);
          if (!kept || cost < kept.cost) kept = { cost, spot, along };
          along = tried.along;
        }
      }
      if (kept) settle(i, side, kept);
    }
    let best = clearElbow(plan, i, side, t, now, hung[i][side]);
    yield;
    // Round somebody stout an arm ends nearer to the flank it comes from.
    const { slide } = script[who[i]].arms[side].on;
    if (pass && slide && best.deep > .010) {
      let out = 1;
      const before = plan.anchors[i][side];
      for (let k = 1; k < 5; k++) {
        settle(i, side, { out: slide ** k, draft: true });
        const next = plan.anchors[i][side] && clearElbow(plan, i, side, t, now, hung[i][side]);
        if (next && next.cost < best.cost) { best = next; out = slide ** k; }
        yield;
      }
      if (out === 1) plan.anchors[i][side] = before;
      else settle(i, side, { out });
      armBones(people[i].human, side).forEach((b, k) => b.quaternion.copy(hung[i][side][k]));
      reach(plan, i, side, t, now, { pole: best.pole });
    }
    plan.anchors[i][side].pole = best.pole;
    plan.anchors[i][side].deep = best.deep;
  }
  // Seat the visible palm and pads at the final angle of the arm.
  for (const { human } of people) drapes.get(human.skeleton)?.sleeves();
  if (plan.trunks) plan.trunks = wornTrunks(people);
  for (const i of [0, 1]) for (const side of sides) {
    const anchor = plan.anchors[i][side];
    if (!anchor) continue;
    const list = armBones(people[i].human, side);
    const reset = () => {
      list.forEach((b, j) => b.quaternion.copy(hung[i][side][j]));
      reach(plan, i, side, t, now, { finish: true });
    };
    reset();
    for (let k = 0; k < 3; k++) {
      if (plan.trunks && sleeveDepth(people[i].sleeves, side, plan.trunks[1 - i]) > .011) {
        const best = clearElbow(plan, i, side, t, now, hung[i][side]);
        anchor.pole = best.pole;
        anchor.deep = best.deep;
        reset();
      }
      const { palmGap, digitGap, thumbGap, values } = fitPads(plan, i, side, anchor);
      yield;
      anchor.values = values ?? anchor.values;
      // The wrist may press a little into the cloth, the hand goes with it.
      // Round a dancer's side the sleeve may rest a little deeper, or the hand stands off the back.
      const sunk = plan.trunks ? sleeveDepth(people[i].sleeves, side, plan.trunks[1 - i]) - (kind === 'dance_hold' ? .019 : .013) : 0;
      // In a hug the soft ball of the thumb gives a little more, or it would hold the palm off the back.
      const digits = Math.min(digitGap, thumbGap + (kind === 'embrace' ? .002 : 0));
      const step = clamp(Math.max(.001 - palmGap, -.004 - digits, sunk), -.018, .018);
      if (Math.abs(step) < .0015 || k === 2) break;
      const { human } = people[1 - i], scale = human.bones[anchor.bone].matrixWorld.getMaxScaleOnAxis();
      const position = v().setFromMatrixPosition(anchor.matrix).addScaledVector(anchor.normal, step / scale);
      anchor.matrix.setPosition(position);
      reset();
    }
  }
  // Fit the second hand over the sleeve after the first has been placed below.
  if (kind === 'assisted_rise') {
    for (const anchor of Object.values(plan.anchors[0])) if (anchor) carrySleeve(b, anchor);
    const body = people[0].envelope, trunk = body.read([], 1, { legs: false });
    const seek = (i, side, guide) => {
      armBones(people[i].human, side).forEach((bone, k) => bone.quaternion.copy(hung[i][side][k]));
      return reach(plan, i, side, t, now, { guide });
    };
    for (const side of sides) {
      const arm = script.b.arms[side], across = side === 'left' ? 'right' : 'left';
      const model = handModel(b.skeleton, side), size = model.hand.matrixWorld.getMaxScaleOnAxis();
      const length = (model.bind.middle_03.p.dot(model.palm.along) + .021) * size;
      const nominal = arm.held(plan, 1, side, t).position;
      const offer = () => { seek(1, side, true); seek(0, across); };
      let best;
      for (const share of [.64, .76, .88]) {
        offer();
        const specs = arm.restOn(plan, share), anchor = lay(plan, 1, side, { ...specs, draft: true });
        if (!anchor) continue;
        const place = v().setFromMatrixPosition(anchor.matrix).applyMatrix4(a.bones[anchor.bone].matrixWorld);
        plan.anchors[1][side] = carrySleeve(a, anchor);
        const hand = seek(1, side), helper = seek(0, across);
        const tip = hand.position.clone().addScaledVector(hand.fingerDir, length);
        const tooNear = Math.max(0, .085 - body.distance(trunk, tip, v()));
        const cost = 2 * hand.position.distanceTo(place) + .4 * place.distanceTo(nominal) + .20 * hand.orientationError
          + 5 * helper.positionError + .20 * helper.orientationError + .08 * hand.wristFlex ** 2 + 5 * tooNear;
        if (!best || cost < best.cost) best = { cost, specs, share };
        yield;
      }
      offer();
      const anchor = best && lay(plan, 1, side, best.specs);
      if (anchor) plan.anchors[1][side] = carrySleeve(a, { ...anchor, share: best.share });
      else delete plan.anchors[1][side];
      if (model.complete) plan.values[1][side] = anglesOf(model, SHAPES.round);
    }
  }

  delete plan.trunks;
  if (kind === 'dance_hold') yield* fitDanceElbows(plan, t, now);
  if (kind === 'assisted_rise') {
    // Seating one wrist moves the sleeve the other person is holding, and each hand
    // that settles moves the sleeve the other one lies on, so they take turns.
    yield* fitSleeves(plan);
    evaluateClosePose(plan, t);
  }
  return plan;
}

/** Pose both people of a plan at `t` seconds, in any order. Outside the plan its ends stay. */
export function evaluateClosePose(plan, t) {
  if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
  if (!plan?.track) throw new TypeError('Expected a plan of planClosePose');
  for (const { human } of plan.people) adultsOnly(human, 'Close poses');
  return poseClose(plan, t);
}

// With `ahead` the sitter's hand is still above the sleeve it will rest on.
// `stood` keeps the bodies for more calls at this time: the first one fills it, and
// for the others they stand as they did, each joint where it was before the arms moved.
function poseClose(plan, t, ahead = false, stood) {
  const time = clamp(t, 0, plan.duration), now = read(plan, time), hands = [{}, {}];
  const lean = stood?.lean ?? plan.people.map((person, i) => stand(person, now[i], time));
  if (stood?.lean) plan.people.forEach(({ human }, i) => putBack(human, stood.joints[i]));
  else if (stood) Object.assign(stood, { lean, joints: plan.people.map(({ human }) => jointsOf(human)) });
  const settle = (i, start, guide) => {
    const person = plan.people[i];
    for (const side of sides) {
      if (start) armBones(person.human, side).forEach((b, k) => b.quaternion.copy(start[side][k]));
      hands[i][side] = reach(plan, i, side, time, now, { guide, finish: true });
    }
    person.human.root.updateMatrixWorld(true);
  };
  if (plan.kind === 'assisted_rise' && sides.some(side => plan.anchors[1][side])) {
    const start = plan.people.map(({ human }) => Object.fromEntries(sides.map(side => [side, armBones(human, side).map(b => b.quaternion.clone())])));
    settle(1, start[1], true);
    settle(0, start[0]);
    // The second hand closes on the sleeve where it is. If each went on to
    // follow the other, both arms would drift. What the first one misses by then
    // is part of its fitted grip.
    if (!ahead) settle(1, start[1]);
  } else (plan.script.order ?? [0, 1]).forEach(i => settle(i));
  for (const { human } of plan.people) drapes.get(human.skeleton)?.sleeves();
  return { time, touching: plan.script.contactAt(time), a: { trunkLean: lean[0], hands: hands[0] }, b: { trunkLean: lean[1], hands: hands[1] } };
}
