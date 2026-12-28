// Two people walk hand in hand. They can differ in height by any amount: a
// child and a parent, or two adults. World metres, +Y up, seconds.
//
// The two walks share one pace and one progress along the way. The held hands
// swing between the two natural arm swings, weighted by the mass of the arms,
// and hang as low as both arms allow. The clasp itself is rigid: palm on palm,
// with the fingers of each hand closed around the other until they touch.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { claspHands } from './clasp.mjs';
import { evaluateLocomotionPose, measureLegLength } from './footstep-pose.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { profileOf, timesAt, walkTogether } from './pair-walk.mjs';
import { naturalSpeed } from './walker.mjs';

export { claspHands };

const { clamp, lerp } = MathUtils;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const at = bone => v().setFromMatrixPosition(bone.matrixWorld);
const Y = v(0, 1, 0);

function person(figure, side) {
  const { skeleton } = figure, bone = name => skeleton.getBoneByName(name + '_' + side[0]);
  figure.root.updateMatrixWorld(true);
  const shoulder = bone('upperarm'), elbow = bone('lowerarm'), hand = bone('hand');
  const upper = at(shoulder).distanceTo(at(elbow)), length = upper + at(elbow).distanceTo(at(hand));
  const reach = length + .7 * at(hand).distanceTo(at(bone('middle_01')));
  const wide = .5 * at(skeleton.getBoneByName('upperarm_l')).distanceTo(at(skeleton.getBoneByName('upperarm_r')));
  const collar = [bone('clavicle'), bone('scapula')].map(joint => [joint, joint.quaternion.clone()]);
  return { figure, side, shoulder, elbow, hand, collar, upper, length, reach, wide, height: at(shoulder).y, leg: measureLegLength(skeleton) };
}

// Plan a walk for two along the middle of the pair. `left` and `right` are
// assembled figures standing on the floor, named from their own point of view.
// `points` are { x, z } on the floor.
export function planHandInHand({ left, right, points, speed, apart, swing = 1, cross, seed = 0, variability = {} }) {
  if (!Array.isArray(points) || points.length < 2) throw new TypeError('Expected at least two points { x, z }');
  if (!left?.skeleton || !right?.skeleton || left === right) throw new TypeError('Expected two different figures');
  const pair = { left: person(left, 'right'), right: person(right, 'left') };
  const { left: L, right: R } = pair, sum = L.length + R.length;
  // The longer legs shorten their step. The shorter ones hurry a little.
  const own = side => naturalSpeed(pair[side].leg, profileOf(pair[side].figure).profile), slow = Math.min(own('left'), own('right'));
  speed ??= lerp(slow, Math.max(own('left'), own('right')), .12);
  // Where the hold hangs. The one whose hand hangs higher keeps a nearly straight
  // arm. The other bends the elbow, or lifts the arm to the side once the hold
  // is near the height of the shoulder.
  const lateral = { left: .09 + .065 * sum, right: .09 + .065 * sum }, between = apart && apart - L.wide - R.wide;
  if (apart !== undefined && !(between > .05 * sum && between < .9 * sum)) throw new RangeError('These hands cannot meet across ' + apart + ' m');
  let low;
  for (let pass = 0; pass < 8; pass++) {
    low = Math.max(...['left', 'right'].map(side => pair[side].height - Math.sqrt((.94 * pair[side].reach) ** 2 - Math.min(lateral[side], .5 * pair[side].reach) ** 2)));
    for (const side of ['left', 'right']) {
      const { height, reach } = pair[side];
      lateral[side] = Math.max(.09 + .065 * sum, Math.sqrt(Math.max(0, (.64 * reach) ** 2 - Math.max(0, height - low) ** 2)));
    }
    const scale = between ? between / (lateral.left + lateral.right) : 1;
    lateral.left *= scale;
    lateral.right *= scale;
  }
  apart = L.wide + R.wide + lateral.left + lateral.right;

  const { plans, clock, duration, length } = walkTogether({ points, speed, variability, seed, figures: { left, right },
    shifts: { left: { aside: R.wide + lateral.right }, right: { aside: -(L.wide + lateral.left) } } });
  const weight = L.length ** 3 / (L.length ** 3 + R.length ** 3);
  // The hands cross at the angle of the two forearms. The elbow points down.
  const forearm = side => {
    const who = pair[side], room = lateral[side], down = who.height - low, far = Math.min(.999 * who.reach, Math.hypot(room, down)), b = who.reach - who.upper;
    const along = Math.acos(clamp((b * b + far * far - who.upper ** 2) / (2 * b * far), -1, 1));
    return Math.atan2(room, down) + along;            // from straight down, towards the other
  };
  cross ??= clamp(forearm('left') + forearm('right'), .5, 2);
  const clasp = claspHands(left, 'right', right, 'left', { cross });
  const plan = { pair, plans, clock, duration, clasp, speed, apart, lateral, weight, low, swing, length, tilt: new Quaternion(), elbows: null };
  // Wrists have limits. Tilt the clasp once for the whole walk, to where both
  // arms take it best over a stride. That also tells where the elbows go. They
  // keep to that side for the whole walk, because the best place of one moment
  // can lie far from that of the next.
  const joints = [left, right].flatMap(({ root, skeleton }) => [root, ...skeleton.bones]).map(o => [o, o.position.clone(), o.quaternion.clone()]);
  const cycle = Math.min(1, 2 * plans.left.gait.stepLength / speed / duration);
  const settle = () => {
    const bent = { left: [], right: [] };
    let miss;
    for (let pass = 0; pass < 8; pass++) {
      const sum = v();
      miss = 0;
      bent.left.length = bent.right.length = 0;
      for (let i = 0; i < 6; i++) {
        const { strain, bend, error } = evaluateHandInHand(plan, (.5 + (i / 6 - .5) * cycle) * duration);
        sum.add(strain);
        miss = Math.max(miss, error.left.turn, error.right.turn);
        for (const side in bent) bent[side].push(bend[side]);
      }
      const angle = sum.multiplyScalar(1 / 6).length();
      if (angle < .004) break;
      plan.tilt.premultiply(new Quaternion().setFromAxisAngle(sum.normalize(), .8 * angle));
    }
    return { bent, miss };
  };
  const { bent } = settle(), back = { left: [v(0, 0, -1)], right: [v(0, 0, -1)] };
  const suited = { left: bent.left.map(({ way }) => way), right: bent.right.map(({ way }) => way) };
  let best;
  // First the side that suits the wrists. Where that asks too much of them once
  // the elbows are clear of the body, both elbows point back, and the hands
  // cross at another angle.
  for (const [ways, more] of [[suited, 0], [back, 0], [back, -.4], [back, .4], [back, -.8]]) {
    if (ways === back) plan.tilt.identity();
    if (more) plan.clasp = claspHands(left, 'right', right, 'left', { cross: cross + more });
    plan.elbows = { left: usual(ways.left), right: usual(ways.right) };
    let now = { bent };
    for (let round = 0; round < 2; round++) {
      plan.elbows = { left: clearOfBody(plan.elbows.left, now.bent.left, -1), right: clearOfBody(plan.elbows.right, now.bent.right, 1) };
      now = settle();
    }
    // A firm hold is worth a few degrees at the wrists.
    const cost = now.miss - .04 * plan.clasp.grip;
    if (!best || cost < best.cost) best = { cost, tilt: plan.tilt.clone(), elbows: plan.elbows, clasp: plan.clasp };
    if (now.miss < .14) break;
  }
  plan.tilt.copy(best.tilt);
  Object.assign(plan, { elbows: best.elbows, clasp: best.clasp });
  for (const [o, position, quaternion] of joints) {
    o.position.copy(position);
    o.quaternion.copy(quaternion);
  }
  for (const { root } of [left, right]) root.updateMatrixWorld(true);
  return plan;
}

// The way that most of these point. Those that point against it do not count,
// because an elbow has two good places at times and the middle is neither.
function usual(ways) {
  const support = way => ways.reduce((sum, other) => sum + Math.max(0, way.dot(other)), 0);
  const main = ways.reduce((best, way) => support(way) > support(best) ? way : best);
  return ways.filter(way => way.dot(main) > 0).reduce((sum, way) => sum.add(way), v());
}

// Turn the way of an elbow about the arm as little as it takes for the elbow to
// stay as far out as that of the arm at rest, which lies against the clothes.
// `bent` lists the arm through a stride and `out` is the side of the held hand.
// The elbow goes round behind the body, never in front of it.
function clearOfBody(way, bent, out) {
  const axis = bent.reduce((sum, { axis }) => sum.add(axis), v()).normalize(), start = way.clone().projectOnPlane(axis).normalize();
  let best, least = Infinity;
  for (let k = -36; k < 36; k++) {
    const angle = k * Math.PI / 36, to = start.clone().applyAxisAngle(axis, angle);
    let inside = 0;
    for (const { axis: line, middle, radius, free } of bent) {
      inside = Math.max(inside, free - out * (middle.x + radius * to.clone().projectOnPlane(line).normalize().x));
    }
    const cost = Math.abs(angle) + (k ? 2 * Math.max(0, to.z) : 0) + 1000 * inside;
    if (cost < least) [best, least] = [to, cost];
  }
  return best;
}

// Pose both figures at one moment. Any moment can be asked for in any order.
// Run the helper driver of each figure afterwards.
export function evaluateHandInHand(plan, t) {
  const { pair, plans, clock, clasp, lateral, weight, low, swing, elbows } = plan, when = timesAt(clock, t), state = {}, shoulder = {}, ahead = {}, free = {};
  for (const side of ['left', 'right']) {
    const who = pair[side];
    for (const [joint, relaxed] of who.collar) joint.quaternion.copy(relaxed);          // a walk leaves the girdle alone
    state[side] = evaluateLocomotionPose(who.figure.skeleton, plans[side], when[side]);
    who.figure.root.updateMatrixWorld(true);
    shoulder[side] = at(who.shoulder);
    ahead[side] = at(who.hand).sub(shoulder[side]);
    free[side] = at(who.elbow).sub(shoulder[side]);
  }
  // Axes of the pair: to its left and ahead.
  const span = shoulder.left.clone().sub(shoulder.right).setY(0), turn = lerp(state.left.yaw, state.right.yaw, .5);
  const front = v(-Math.sin(turn), 0, Math.cos(turn)), side = v().crossVectors(Y, front);
  const sway = clamp(swing * (weight * ahead.left.dot(front) + (1 - weight) * ahead.right.dot(front)) * .75, -.3, .3);
  const { left: L, right: R } = pair;
  const bounce = weight * (shoulder.left.y - L.height) + (1 - weight) * (shoulder.right.y - R.height);
  const hold = shoulder.right.clone().addScaledVector(span, lateral.right / (lateral.left + lateral.right)).addScaledVector(front, sway);
  hold.y = low + bounce + sway * sway / (2 * Math.min(L.length, R.length));

  // The palm of the larger hand faces back and towards the smaller figure.
  const [A, B] = clasp.hands, lead = L.height >= R.height, sign = lead ? 1 : -1;
  const facing = front.clone().multiplyScalar(-.86).addScaledVector(side, -sign * .5).normalize();
  const along = (from, normal) => hold.clone().sub(from).projectOnPlane(normal).normalize();
  const basis = (hand, dir, normal) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(v().crossVectors(dir, normal), dir, normal))
    .multiply(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(v().crossVectors(hand.along, hand.normal), hand.along, hand.normal)).invert());
  const own = lead ? A : B, dir = along(lead ? shoulder.left : shoulder.right, facing);
  const heading = new Quaternion().setFromAxisAngle(Y, -turn), tilt = heading.clone().multiply(plan.tilt).multiply(heading.clone().invert());
  const turned = tilt.multiply(basis(own, dir, facing)), error = {}, bend = {}, strain = v(), back = heading.clone().invert();
  const wrist = hold.clone().sub(own.along.clone().multiplyScalar(.75 * own.size).addScaledVector(own.normal, own.front).applyQuaternion(turned));
  const first = new Matrix4().compose(wrist, turned, v(1, 1, 1)), second = first.clone().multiply(lead ? clasp.place : clasp.back);
  for (const [name, goal] of Object.entries(lead ? { left: first, right: second } : { left: second, right: first })) {
    const who = pair[name], position = v(), quaternion = new Quaternion();
    goal.decompose(position, quaternion, v());
    const solved = solveHandChain(who.figure.skeleton, who.side, { position, quaternion,
      ...elbows && { elbowPole: elbows[name].clone().applyQuaternion(heading).add(position), elbowFixed: true } }, { spine: false });
    error[name] = { position: solved.positionError, turn: solved.orientationError };
    // How far the elbow stands off the line from shoulder to wrist, and where.
    const axis = solved.position.clone().sub(solved.shoulder).normalize().applyQuaternion(back), middle = solved.elbow.clone().sub(solved.shoulder).applyQuaternion(back);
    const way = middle.clone().projectOnPlane(axis);
    bend[name] = { way, axis, middle: middle.sub(way), radius: way.length(), free: (name === 'left' ? -1 : 1) * free[name].applyQuaternion(back).x };
    const rest = solved.quaternion.clone().multiply(quaternion.invert());
    if (rest.w < 0) rest.set(-rest.x, -rest.y, -rest.z, -rest.w);
    const half = Math.sqrt(Math.max(0, 1 - rest.w * rest.w));
    if (half > 1e-6) strain.add(v(rest.x, rest.y, rest.z).multiplyScalar(2 * Math.atan2(half, rest.w) / half));
  }
  strain.applyQuaternion(back);
  for (const [i, name] of ['left', 'right'].entries()) {
    const who = pair[name];
    clasp.hands[i].model.apply(clasp.angles[i]);
    who.figure.root.updateMatrixWorld(true);
  }
  return { ...state, hold, sway, error, strain, bend, time: when };
}
