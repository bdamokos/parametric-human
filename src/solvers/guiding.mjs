// A blind person walks with a sighted guide: half a pace behind and to one
// side, with a hand round the guide's arm just above the elbow. The four
// fingers lie on the inside of that arm and the thumb on the outside, as round
// a glass of water. World metres, +Y up, seconds.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { createHelperDriver } from '../shared/helpers.mjs';
import { expectOptions } from '../shared/options.mjs';
import { isDressed } from '../shared/worn.mjs';
import { createSurfaceReader } from '../shared/worn-surface.mjs';
import { close, fist, open, solid } from './clasp.mjs';
import { basis, checkPair, settle } from './encounter-body.mjs';
import { easyElbow } from './easy-arm.mjs';
import { evaluateLocomotionPose, measureLegLength } from './footstep-pose.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { profileOf, timesAt, walkTogether } from './pair-walk.mjs';
import { naturalSpeed } from './walker.mjs';

const { clamp, lerp } = MathUtils, DEG = Math.PI / 180, Y = new Vector3(0, 1, 0), ones = new Vector3(1, 1, 1);
const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld);
const opposite = { left: 'right', right: 'left' };

// The thumb goes round the other side of the arm.
const thumbs = [{ abduct: 42, flex: 0, roll: 0, mcp: 0, ip: 0 }, { abduct: 30, flex: 38, roll: 40, mcp: 40, ip: 45 }];

function limbs(human, side) {
  const { bones } = human, bone = name => bones[name + '_' + side[0]];
  human.root.updateMatrixWorld(true);
  const upper = at(bone('upperarm')).distanceTo(at(bone('lowerarm'))), fore = at(bone('lowerarm')).distanceTo(at(bone('hand')));
  const collar = [bone('clavicle'), bone('scapula')].map(joint => [joint, joint.quaternion.clone()]);
  return { human, side, sign: side === 'left' ? 1 : -1, shoulder: bone('upperarm'), elbow: bone('lowerarm'), hand: bone('hand'), upper, fore, collar, palm: handModel(human.skeleton, side).palm,
    wide: .5 * at(bones.upperarm_l).distanceTo(at(bones.upperarm_r)), leg: measureLegLength(human.skeleton) };
}

// How thick the arm is just above the elbow, in what it wears: a round bar in
// the frame of its bone.
function sleeveOf({ human, side, shoulder, elbow, upper }, wide) {
  const reader = createSurfaceReader(human), name = 'upperarm_' + side[0], scale = shoulder.getWorldScale(new Vector3()).x, into = reader.space(name);
  const down = at(elbow).applyMatrix4(into), length = down.length();
  down.normalize();
  const high = length - (.5 * wide + .1 * upper) / scale, half = .5 * wide / scale, sectors = Array(12).fill(0), points = Array(12);
  const across = new Vector3().crossVectors(down, Math.abs(down.x) < .9 ? new Vector3(1, 0, 0) : Y).normalize(), other = new Vector3().crossVectors(down, across), p = new Vector3();
  const own = new Set(human.skeleton.bones.flatMap(({ name: bone }, i) => /^(upper|lower)arm_/.test(bone) && bone.endsWith(side[0]) ? [i] : []));
  for (const mesh of human.lod[0]) {
    if (!mesh.isSkinnedMesh || !isDressed(mesh)) continue;
    const xyz = reader.points(mesh, into), { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < xyz.length / 3; i++) {
      p.fromArray(xyz, 3 * i);
      if (Math.abs(p.dot(down) - high) > half) continue;
      // Only what goes with the arm, not the side of the chest beside it.
      let share = 0;
      for (let k = 0; k < 4; k++) if (own.has(skinIndex.getComponent(i, k))) share += skinWeight.getComponent(i, k);
      if (share < .8) continue;
      const u = p.dot(across), w = p.dot(other), r = Math.hypot(u, w), k = Math.floor((Math.atan2(w, u) / (2 * Math.PI) + 1) * 12) % 12;
      if (r > sectors[k]) { sectors[k] = r; points[k] = [u, w]; }
    }
  }
  const found = points.filter(Boolean);
  if (found.length < 8) throw new Error('No arm to hold on to above the ' + side + ' elbow');
  const [u, w] = [0, 1].map(i => { const list = found.map(q => q[i]); return .5 * (Math.min(...list) + Math.max(...list)); });
  const radius = found.reduce((sum, q) => sum + Math.hypot(q[0] - u, q[1] - w), 0) / found.length;
  const centre = down.clone().multiplyScalar(high).addScaledVector(across, u).addScaledVector(other, w);
  return { down, centre, radius: .97 * radius * scale };
}

// Plan a walk along `points`, the way of the guide. `side` is the arm that the
// guide offers.
export function planGuiding(guide, guided, { points, side = 'left', speed, seed = 0, variability = {}, ...more } = {}) {
  expectOptions(more, ['points', 'side', 'speed', 'seed', 'variability'], 'option');
  expectOptions(variability, ['guide', 'guided'], 'person in variability');
  if (!Array.isArray(points) || points.length < 2) throw new TypeError('Expected at least two points { x, z }');
  if (!opposite[side]) throw new RangeError('Expected side as left or right');
  checkPair(guide, guided, 'Sighted guiding');
  for (const human of [guide, guided]) human.setPose({ surfaceY: 0 });
  const lead = limbs(guide, side), follow = limbs(guided, opposite[side]);
  const own = ({ human, leg }) => naturalSpeed(leg, profileOf(human).profile);
  // Both take it a little slower than either would alone.
  speed ??= .9 * Math.min(own(lead), own(follow));
  // The shoulder of the one is behind the elbow of the other.
  const aside = lead.sign * (lead.wide + .055 + follow.wide + .03), behind = .11 + follow.fore;
  const hand = solid(guided, follow.side), sleeve = sleeveOf(lead, .85 * hand.wide);
  const { plans, clock, duration, length } = walkTogether({ points, speed, seed, figures: { left: guide, right: guided }, variability: { left: variability.guide, right: variability.guided }, shifts: { left: { aside: 0 }, right: { aside, behind } } });
  const plan = { lead, follow, plans, clock, duration, length, speed, sleeve, hand, behind, aside, drives: [guide, guided].map(createHelperDriver) };
  const { along, normal, front, size, model: { palm } } = hand, from = anglesOf(hand.model, { ...open, thumb: thumbs[0] });
  // Close the hand round the arm, which is a bar across the palm at the roots
  // of the fingers, straight or aslant.
  const gripAt = (slope, share) => {
    const axis = palm.radial.clone().applyAxisAngle(normal, slope * DEG).normalize(), centre = along.clone().multiplyScalar(share * size).addScaledVector(normal, front + sleeve.radius - .003);
    const bar = [{ digit: 'arm', a: centre.clone().addScaledVector(axis, -.12), b: centre.clone().addScaledVector(axis, .12), r: sleeve.radius }], values = from.slice();
    close(hand, values, bar, anglesOf(hand.model, { ...fist, thumb: thumbs[1] }));
    // How far each end stands off, and how far the thumb comes round, in degrees from the palm.
    const back = normal.clone().addScaledVector(axis, -normal.dot(axis)).normalize();
    let off = 0, round = 0;
    for (const { digit, b, r } of hand.shape(values)) if (digit !== 'palm') {
      const line = b.clone().sub(centre);
      line.addScaledVector(axis, -line.dot(axis));
      off += clamp(line.length() - sleeve.radius - r, 0, .03);
      if (digit === 'thumb') round = line.angleTo(back.clone().negate()) / DEG;
    }
    return { axis, centre, values, slope, share, off: off + .0004 * Math.max(0, 100 - round) };
  };
  const grips = [-20, -8, 4, 16, 28].map(slope => [.7, .85, 1].map(share => gripAt(slope, share)).sort((a, b) => a.off - b.off)[0]);
  // How it lies round the arm, over a stride: from the back, with the fingers
  // inside, turned as it suits the wrist.
  const joints = [guide, guided].flatMap(({ root, skeleton }) => [root, ...skeleton.bones]).map(o => [o, o.position.clone(), o.quaternion.clone()]);
  const cycle = Math.min(1, 2 * plans.left.gait.stepLength / speed / duration), guidedJoints = joints.slice(1 + guide.skeleton.bones.length);
  const stride = [0, .25, .5, .75].map(u => {
    const { heading } = walk(plan, (.5 + (u - .5) * cycle) * duration);
    return { arm: lead.shoulder.matrixWorld.clone(), heading, pose: guidedJoints.map(([o]) => [o, o.position.clone(), o.quaternion.clone()]) };
  });
  const place = list => { for (const [o, position, quaternion] of list) (o.position.copy(position), o.quaternion.copy(quaternion)); };
  const ease = ({ arm, pose }, hold) => {
    place(pose);
    guided.root.updateMatrixWorld(true);
    const goal = goalOf(plan, arm, hold), solved = solveHandChain(guided.skeleton, follow.side, goal, { spine: false }), { elbow, cost } = easyElbow(guided.skeleton, follow.side, goal, solved, true);
    return { goal, elbow, cost: cost + 4e4 * solved.positionError ** 2 };
  };
  let best;
  for (const grip of grips) {
    const holdFor = round => holdOf(plan, stride[0], grip, round);
    const cost = ([round]) => stride.reduce((sum, moment) => sum + ease(moment, holdFor(round)).cost, 0) / stride.length + 2 * ((round - 45 * DEG) / (30 * DEG)) ** 2 + 150 * grip.off;
    const found = [25, 60].map(round => settle([round * DEG], [.2], cost, 5)).sort((a, b) => a.cost - b.cost)[0];
    if (!best || found.cost < best.cost) best = { cost: found.cost, round: found.x[0], grip, hold: holdFor(found.x[0]) };
  }
  Object.assign(plan, best);
  // The elbow keeps to one side of the wrist, seen from the way they walk.
  plan.pole = stride.reduce((sum, moment) => {
    const { goal, elbow } = ease(moment, plan.hold);
    return sum.add(elbow.sub(goal.position).applyQuaternion(moment.heading.clone().invert()));
  }, new Vector3()).divideScalar(stride.length);
  place(joints);
  for (const { root } of [guide, guided]) root.updateMatrixWorld(true);
  return plan;
}

// A hand on the arm, in the frame of that arm's bone. `round` says how far it
// comes round the back of the arm, from 0 on its inside.
function holdOf({ lead, sleeve, hand }, { arm, heading }, { axis, centre }, round) {
  const turn = rotationOf(arm), up = sleeve.down.clone().applyQuaternion(turn).negate(), inward = new Vector3(-lead.sign, 0, 0).applyQuaternion(heading);
  const ahead = new Vector3(0, 0, 1).applyQuaternion(heading).projectOnPlane(up).normalize();
  const palm = inward.projectOnPlane(up).projectOnPlane(ahead).normalize().multiplyScalar(-Math.cos(round)).addScaledVector(ahead, Math.sin(round));
  return { centre, quaternion: turn.invert().multiply(basis(up, palm)).multiply(basis(axis, hand.normal).invert()) };
}
const rotationOf = matrix => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(matrix));

// Where the wrist of the guided one goes for a place of the arm.
function goalOf({ sleeve }, arm, { centre, quaternion }) {
  const turn = rotationOf(arm).multiply(quaternion);
  return { position: sleeve.centre.clone().applyMatrix4(arm).sub(centre.clone().applyQuaternion(turn)), quaternion: turn };
}

// Both walks, and the arm that the guide offers: hanging a little out from the
// side with the forearm forward.
function walk({ lead, follow, plans, clock }, t) {
  const when = timesAt(clock, t), state = {};
  for (const [name, { human, collar }, side] of [['guide', lead, 'left'], ['guided', follow, 'right']]) {
    for (const [joint, relaxed] of collar) joint.quaternion.copy(relaxed);
    state[name] = evaluateLocomotionPose(human.skeleton, plans[side], when[side]);
    human.root.updateMatrixWorld(true);
  }
  const { yaw, chestYaw } = state.guide, heading = new Quaternion().setFromAxisAngle(Y, -lerp(yaw, chestYaw, .5)), { upper, fore, sign, palm } = lead;
  const way = (x, y, z) => new Vector3(sign * x, y, z).normalize().applyQuaternion(heading);
  const elbow = at(lead.shoulder).addScaledVector(way(.2, -1, -.02), upper), out = way(-.1, -.12, 1), inside = way(-1, -.35, 0).projectOnPlane(out).normalize();
  solveHandChain(lead.human.skeleton, lead.side, { position: elbow.clone().addScaledVector(out, fore), quaternion: basis(out, inside).multiply(basis(palm.along, palm.normal).invert()),
    elbowPole: elbow, elbowFixed: true }, { spine: false });
  lead.human.root.updateMatrixWorld(true);
  return { ...state, heading };
}

// Pose both at one moment. Any moment can be asked for in any order.
export function evaluateGuiding(plan, t) {
  for (const { human } of [plan.lead, plan.follow]) adultsOnly(human, 'Sighted guiding');
  const { lead, follow, hand, grip, hold, pole, drives } = plan, { guide, guided, heading } = walk(plan, t);
  const goal = goalOf(plan, lead.shoulder.matrixWorld, hold), elbow = pole.clone().applyQuaternion(heading).add(goal.position);
  const solved = solveHandChain(follow.human.skeleton, follow.side, { ...goal, elbowPole: elbow, elbowFixed: true }, { spine: false });
  hand.model.apply(grip.values);
  for (const drive of drives) drive();
  for (const { human } of [lead, follow]) human.root.updateMatrixWorld(true);
  return { guide, guided, error: { position: solved.positionError, turn: solved.orientationError } };
}
