// A person opens a hinged door and walks through. The place of the door is all
// a scene has to give: planDoor finds where to stand, which hand, when the leaf
// moves and when the hand lets go, and evaluateDoor poses any moment of it.
//
// The walk is two plans of footsteps, to the handle and on through the opening.
// The second begins while the first still settles, and the leaf turns while the
// body already moves: nobody waits for a door to be fully open. Between grasp
// and release the hand is fixed to the handle, so it cannot slide. Times are
// tried from the quickest on, until the leaf keeps clear of the body. Metres,
// seconds, and degrees for what a caller sees. Sources: docs/doors.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { KNOB, LEVER, PULL_BAR, PUSH_PLATE, handleIn, leafIn, readDoor, signsOf } from '../shared/door-geometry.mjs';
import { createHelperDriver } from '../shared/helpers.mjs';
import { planArmMotion } from './arm-motion.mjs';
import { bodyCapsules } from './body-capsules.mjs';
import { evaluateLocomotionPose, planFootsteps } from './footstep-pose.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { holdTarget, shoulderHeight } from './hand-holds.mjs';
import { rigFor, setWorld } from './locomotion-rig.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { measureArms } from './push-plan.mjs';

const degree = Math.PI / 180, Y = new Vector3(0, 1, 0), STEP = 1 / 15;
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const ease = x => { const u = clamp(x); return u * u * u * (10 + u * (6 * u - 15)); };
const sign = side => side === 'left' ? 1 : -1;
const OPTIONS = ['door', 'start', 'through', 'hand', 'close', 'speed', 'seed', 'walker'];
// Seconds. The hand sets off for the handle before the last foot lands, and is
// there soon after. All of these are choices, made by eye.
const REACH = .62, LAND = .1, CLOSE = .16, TURN = .34, LEAVE = .5, COAST = .05, MERGE = .55;
// How near the body may come to the leaf and the frame, clothes included.
const CLEAR = .02, CLOTH = .012;
// Shoulder to wrist in arm lengths. The trunk leans after the hand for the last bit.
const FAR = 1.17;
// Once the leaf is this far open the hand goes over from the handle to the leaf:
// to its face for a push, round its edge to the back for a pull. It stays there
// up to `most` degrees. A plan below `least` is the last resort.
const LEAF = { push: { from: 9, least: 57, most: 74 }, pull: { from: 27, least: 47, most: 74 } }, SWAP = { push: .3, pull: .38 };
const lent = bone => [bone, bone.position.clone(), bone.quaternion.clone()];
const restore = saved => { for (const [bone, p, q] of saved) { bone.position.copy(p); bone.quaternion.copy(q); } saved[0][0].updateWorldMatrix(true, true); };

// Where the hand is on the closed door, in the frame of the opening, for a
// shoulder that stands there.
function takeHandle(door, hand, shoulder, arms) {
  const { h, s } = signsOf(door), { type, height, backset } = door.handle, x = -h * (door.width / 2 - backset);
  const face = leafIn(door, 0).elements[14] - s * door.thickness / 2 - door.thickness / 2, palm = arms.palm;
  if (type === 'lever') return holdTarget({ type: 'rail', hand, radius: LEVER.radius }, new Vector3(x + h * .072, height, face - LEVER.out), new Vector3(1, 0, 0), shoulder, arms);
  if (type === 'pull_bar' && door.opens === 'pull') return holdTarget({ type: 'pole', hand, radius: PULL_BAR.radius }, new Vector3(x, height, face - PULL_BAR.out), new Vector3(0, 1, 0), shoulder, arms);
  const elbowPole = shoulder.clone().add(new Vector3(.45 * sign(hand), -1, -.35));
  if (type === 'pull_bar') {
    // The ball of the hand and the fingers on the plate, the heel a little off
    // it: a wrist does not bend back far enough for a flat palm this low.
    const off = 24, dir = new Vector3(-.1 * sign(hand) * Math.cos(off * degree), Math.cos(off * degree), Math.sin(off * degree)).normalize(), normal = new Vector3(0, 0, 1);
    normal.addScaledVector(dir, -normal.dot(dir)).normalize();
    const straight = { mcp: -off, pip: 4, dip: 2 };
    return { position: new Vector3(x + h * .025, height + .2, face - PUSH_PLATE.thick).addScaledVector(dir, -palm).addScaledVector(normal, -.014), fingerDir: dir, palmNormal: normal, grasp: { type: 'angles', angles: { index: straight, middle: straight, ring: straight, pinky: straight } }, elbowPole };
  }
  // A knob lies between the fingers on top and the thumb below, with the hand
  // in line with the forearm, so that turning it turns the forearm.
  const slope = 14 * degree, centre = new Vector3(x, height, face - KNOB.out), ahead = centre.clone().sub(shoulder).setY(0).normalize().applyAxisAngle(Y, 10 * degree * sign(hand));
  const dir = ahead.clone().multiplyScalar(Math.cos(slope)).addScaledVector(Y, -Math.sin(slope)), normal = ahead.clone().multiplyScalar(-Math.sin(slope)).addScaledVector(Y, -Math.cos(slope));
  // The bar that the fingers close on runs along the spindle.
  return vary({ position: centre.clone().addScaledVector(dir, -1.1 * palm).addScaledVector(normal, -KNOB.radius - .01), fingerDir: dir, palmNormal: normal,
    grasp: { type: 'cylinder', radius: KNOB.radius, bar: {} }, elbowPole }, centre, new Vector3(0, 0, 1), 0, 0);
}

// A hand flat on the leaf near its edge, in the frame of the opening with the
// door closed. The fingers point up, `roll` degrees to the side of the hinges,
// and the heel of the hand is `off` degrees from the leaf.
function onLeaf(door, y, roll, off, palm) {
  const { h, s } = signsOf(door), front = leafIn(door, 0).elements[14] - (s + 1) * door.thickness / 2, a = roll * degree, b = off * degree;
  const into = new Vector3(0, 0, s), dir = new Vector3(h * Math.sin(a), Math.cos(a), 0).multiplyScalar(Math.cos(b)).addScaledVector(into, Math.sin(b)), normal = into.clone().addScaledVector(dir, -into.dot(dir)).normalize();
  const straight = { mcp: -Math.min(off, 24), pip: 4, dip: 2 }, x = -h * (door.width / 2 - (s > 0 ? .13 : .1));
  return { position: new Vector3(x, y, front + (s > 0 ? 0 : door.thickness)).addScaledVector(dir, -palm).addScaledVector(normal, -.014), fingerDir: dir, palmNormal: normal, grasp: { type: 'angles', angles: { index: straight, middle: straight, ring: straight, pinky: straight } } };
}
const basis = ({ fingerDir, palmNormal }) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(palmNormal.clone().cross(fingerDir), palmNormal, fingerDir));

// The same hold with the hand rolled round the bar and lying more or less
// aslant on it, in degrees. A palm on a plate and a hand on a knob only spin.
function vary({ position, fingerDir, palmNormal, grasp, ...rest }, centre, axis, roll, slant) {
  const hand = [position.clone().sub(centre), fingerDir.clone(), palmNormal.clone()];
  for (const p of hand) p.applyAxisAngle(palmNormal, slant * degree);
  for (const p of hand) p.applyAxisAngle(axis, roll * degree);
  const [from, dir, normal] = hand, out = { ...rest, position: from.add(centre), fingerDir: dir, palmNormal: normal, grasp };
  if (grasp.bar) {
    const across = dir.clone().cross(normal), own = p => [p.dot(across), p.dot(normal), p.dot(dir)];
    out.grasp = { ...grasp, bar: { at: own(centre.clone().sub(out.position)), axis: own(axis) } };
  }
  return out;
}

// The gap between a capsule and a box on the floor plan: the leaf and the walls
// are as high as the person, or higher.
const local = new Vector3();
function gapTo(capsule, inverse, [x0, x1], [z0, z1]) {
  let least = Infinity;
  for (let i = 0; i <= 4; i++) {
    local.set(capsule.a[0] + (capsule.b[0] - capsule.a[0]) * i / 4, 0, capsule.a[2] + (capsule.b[2] - capsule.a[2]) * i / 4);
    if (inverse) local.applyMatrix4(inverse);
    const dx = Math.max(x0 - local.x, local.x - x1), dz = Math.max(z0 - local.z, local.z - z1);
    least = Math.min(least, (dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz)) - capsule.radius);
  }
  return least;
}
const span = (a, b) => a < b ? [a, b] : [b, a];
const ARM = /^(upper_arm|forearm|hand|thumb|index|middle|ring|pinky)/;
// How far a body in the frame of the opening is from the leaf and the walls.
// An arm that is busy at the handle does not count.
function clearance(door, capsules, angle, busy) {
  const { h, s } = signsOf(door), inverse = leafIn(door, angle).invert(), wide = span(0, -h * door.width), thick = span(0, -s * door.thickness), half = door.width / 2, deep = door.wall / 2 + .012;
  let leaf = Infinity, frame = Infinity;
  for (const c of capsules) {
    if (busy && c.side === busy && ARM.test(c.part)) continue;
    leaf = Math.min(leaf, gapTo(c, inverse, wide, thick));
    if (Math.min(c.a[2], c.b[2]) - c.radius < deep && Math.max(c.a[2], c.b[2]) + c.radius > -deep) frame = Math.min(frame, gapTo(c, null, [half, 9], [-deep, deep]), gapTo(c, null, [-9, -half], [-deep, deep]));
  }
  return { leaf, frame };
}

// Where to stand. The shoulder comes about an arm's length from the handle. For
// a leaf that comes towards the person, the body is out of its way as well.
function placeFor(door, hand, grip, arms, tall, round, toes) {
  const { h, s } = signsOf(door), k = sign(hand), drop = grip.y - tall + .03, far = (door.opens === 'push' ? .98 : 1.02) * (arms.upper + arms.fore) + .55 * arms.palm, flat = Math.sqrt(Math.max(.12, far * far - drop * drop));
  const pivot = new Vector3(h * door.width / 2, 0, s * door.wall / 2);
  let best;
  for (let yaw = -30; yaw <= 30; yaw += 5) for (let x = -1.4; x <= 1.4; x += .02) for (let z = -1.3; z < -.25; z += .02) {
    const c = Math.cos(yaw * degree), n = Math.sin(yaw * degree), shoulder = new Vector3(x + k * arms.half * c, 0, z - k * arms.half * n), dx = grip.x - shoulder.x, dz = grip.z - shoulder.z;
    const ahead = dx * n + dz * c, aside = dx * c - dz * n; // from the shoulder
    let cost = 8 * (Math.hypot(dx, dz) - flat) ** 2 + 2.5 * (aside + .04 * k) ** 2 + (yaw * degree) ** 2 * .3 + 10 * Math.max(0, .12 - ahead) ** 2;
    if (door.opens === 'pull') cost += 1.5 * (x + h * (door.width / 2 + .1)) ** 2 + 200 * Math.max(0, door.width + round + .045 - Math.hypot(x - pivot.x, z - pivot.z)) ** 2
      + 200 * Math.max(0, door.width + .09 - Math.hypot(x + h * .1 * c + toes * n - pivot.x, z - h * .1 * n + toes * c - pivot.z)) ** 2;
    else cost += .2 * x * x + 200 * Math.max(0, Math.abs(x) + round + (k * h > 0 ? .17 : .075) - door.width / 2) ** 2;
    cost += 500 * Math.max(0, toes + (s > 0 ? .02 : door.wall / 2) + z) ** 2;
    if (!best || cost < best.cost) best = { cost, x, z, yaw };
  }
  return best;
}

// Turn the trunk and the head for what the arm does. `lean` tips the chest
// forward, `look` from 0 to 1 takes the head towards the handle.
const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld), turned = bone => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(bone.matrixWorld));
function attend(rig, lean, twist, look, point) {
  const { spine, neck, head } = rig, bones = [neck, head].map(l => l.b);
  const way = new Vector3(0, 0, 1).applyQuaternion(turned(spine[2].b).multiply(spine[2].q.clone().invert())).setY(0).normalize(), across = Y.clone().cross(way);
  const own = bones.map(turned);
  if (lean || twist) spine.forEach(l => { l.b.updateWorldMatrix(true, false); setWorld(l, new Quaternion().setFromAxisAngle(Y, twist / 3).multiply(new Quaternion().setFromAxisAngle(across, lean / 3)).multiply(turned(l.b)).multiply(l.q.clone().invert())); });
  if (!look && !lean && !twist) return;
  const facing = new Vector3(0, 0, 1).applyQuaternion(own[1].clone().multiply(head.q.clone().invert())), eye = at(head.b).add(new Vector3(0, .07, 0)), to = point.clone().sub(eye).normalize();
  const yaw = v => Math.atan2(v.dot(across), v.dot(way)), up = v => Math.asin(clamp(v.y, -1, 1));
  const side = look * clamp(yaw(to) - yaw(facing), -.6, .6), nod = look * clamp(up(to) - up(facing), -.42, .3) * .8;
  const turn = share => new Quaternion().setFromAxisAngle(Y, side * share).multiply(new Quaternion().setFromAxisAngle(across, -nod * share));
  [neck, head].forEach((l, i) => { l.b.parent.updateWorldMatrix(true, false); setWorld(l, turn([.45, 1][i]).multiply(own[i]).multiply(l.q.clone().invert())); });
}

// The figure without its working arm: the walk to the door, then through it.
function poseBody(plan, t) {
  const { skeleton, rig, approach, passage, leaves, saved } = plan, mix = ease((t - leaves) / MERGE);
  for (const [bone, , q] of saved) bone.quaternion.copy(q);
  if (mix < 1) evaluateLocomotionPose(skeleton, approach, t);
  if (mix > 0) {
    const from = mix < 1 && skeleton.bones.map(lent);
    evaluateLocomotionPose(skeleton, passage, Math.max(0, t - leaves));
    if (from) {
      for (const [bone, p, q] of from) { bone.position.lerp(p, 1 - mix); bone.quaternion.slerp(q, 1 - mix); }
      skeleton.bones[0].updateWorldMatrix(true, true);
    }
  }
  if (!plan.look) return;
  const { events: e, lean } = plan;
  // Towards the handle to reach it, and back again with a leaf that is pulled.
  const near = ease((t - e.reach) / REACH) * (1 - ease((t - e.release + .1) / .6)), back = ease((t - e.open - .1) / .5);
  const look = ease((t - e.reach + .55) / .45) * (1 - ease((t - e.open - .05) / .6));
  attend(rig, near * (lean[0] + (lean[1] - lean[0]) * back), near * back * plan.twist, look, plan.look);
}

// Thrown where another way to stand may still help.
class Tight extends RangeError {}
export function planDoor(human, options = {}) {
  let first;
  for (const last of [false, true]) for (const more of [0, 8, -6, 14]) try {
    return planWith(human, options, more, last);
  } catch (error) {
    if (!(error instanceof Tight)) throw error;
    first ??= error;
  }
  throw new RangeError(first.message);
}

function planWith(human, options, more, last) {
  if (!human?.skeleton) throw new TypeError('Expected a human from assembleHuman');
  checkObjectOptions(options, OPTIONS);
  const { through = 1.4, hand: wish = 'auto', close = false, speed, seed = 0, walker } = options, door = readDoor(options.door), { h, s } = signsOf(door), start = options.start ?? { distance: 2 };
  if (!['auto', 'left', 'right'].includes(wish)) throw new RangeError("Expected hand 'auto', 'left' or 'right'");
  if (close !== false && close !== 'behind') throw new RangeError("Expected close false or 'behind'");
  if (!(through >= .6 && through <= 20)) throw new RangeError('Expected through from 0.6 to 20 m');
  if (!Number.isFinite(seed)) throw new TypeError('Expected a finite seed');
  checkObjectOptions(start, ['x', 'z', 'yaw', 'distance']);
  if (start.distance !== undefined && (start.x !== undefined || start.z !== undefined)) throw new TypeError('Use either start.distance or start.x and start.z');
  if (start.distance !== undefined ? !(start.distance >= .8 && start.distance <= 30) : !Number.isFinite(start.x) || !Number.isFinite(start.z)) throw new RangeError('Expected start { x, z, yaw } or { distance } from 0.8 to 30 m');
  if (start.yaw !== undefined && !Number.isFinite(start.yaw)) throw new TypeError('Expected a finite start.yaw');

  const { skeleton } = human;
  human.setPose({});
  const rig = rigFor(skeleton), arms = measureArms(skeleton, rig), tall = shoulderHeight(rig, arms), saved = skeleton.bones.map(lent);
  const world = new Matrix4().makeRotationAxis(Y, door.yaw * degree).setPosition(door.position.x, 0, door.position.z), inward = world.clone().invert();
  const out = (x, z) => new Vector3(x, 0, z).applyMatrix4(world), heading = yaw => -(door.yaw + yaw) * degree;
  // Half the breadth of the trunk, and how far the hanging arms stick out.
  const home = human.root.matrixWorld.clone().invert(), standing = bodyCapsules(human).map(c => ({ ...c, a: new Vector3(...c.a).applyMatrix4(home), b: new Vector3(...c.b).applyMatrix4(home) }));
  const reachOf = (list, axis) => Math.max(...list.flatMap(c => [c.a, c.b].map(p => Math.abs(p[axis] - standing[0].a[axis] * (axis === 'z')) + c.radius)));
  const trunk = standing.filter(c => c.side === null || c.part === 'thigh' || c.part === 'shoulder'), breadth = reachOf(trunk, 'x') + CLOTH, half = reachOf(standing.filter(c => !/_\d/.test(c.part)), 'x') + CLOTH;
  const spare = door.width - (breadth + half);
  if (spare < .06) throw new RangeError(`This person needs a door of ${(breadth + half + .06).toFixed(2)} m or wider`);

  // The hand on the side of the handle, from where each one stands: straight in
  // front of a leaf that goes away, beside the latch for one that comes closer.
  const latch = h > 0 ? 'right' : 'left', hand = wish !== 'auto' ? wish : door.opens === 'push' ? latch : door.hingeSide, k = sign(hand);
  const { type, height, backset } = door.handle, spindle = new Vector3(-h * (door.width / 2 - backset) + (type === 'lever' ? h * .072 : 0), height, s * (door.wall / 2) - (s + 1) * door.thickness / 2 - (type === 'pull_bar' && s > 0 ? 0 : .055));
  // How far the trunk leans to the handle, in degrees: more for a low one.
  const flat = Math.sqrt(Math.max(0, (arms.upper + arms.fore + .4 * arms.palm) ** 2 - (tall - spindle.y) ** 2));
  const bow = clamp(Math.asin(clamp((.46 - flat) / .5)) / degree, 8, 24) + more;
  // The trunk leans towards the handle while the hand has it.
  const tipped = y => Math.max(0, y - .95 * rig.legLength) * Math.sin((s > 0 ? bow : bow - 8) * degree), lean = c => ({ ...c, a: [c.a[0], c.a[1], c.a[2] + tipped(c.a[1])], b: [c.b[0], c.b[1], c.b[2] + tipped(c.b[1])] });
  const depth = c => reachOf(standing.filter(p => p.part === c), 'z');
  const stance = placeFor(door, hand, spindle, arms, tall, Math.max(.2, breadth), Math.max(depth('foot'), depth('chest') + tipped(tall - .08)) + CLOTH + CLEAR + .03);
  const stop = out(stance.x, stance.z);
  const from = start.distance !== undefined ? out(stance.x * .6, stance.z - start.distance) : new Vector3(start.x, 0, start.z);
  const startYaw = start.distance !== undefined ? heading(start.yaw ?? 0) : -(start.yaw ?? door.yaw) * degree;
  const approach = planFootsteps({ skeleton, startPos: from, startYaw, targetPos: stop, targetYaw: heading(stance.yaw), seed, ...speed !== undefined && { speed }, ...walker && { walker } });
  if (!approach.steps.length) throw new RangeError('Expected a start away from the door');
  const feet = side => ({ position: approach.feet[side].position, yaw: approach.feet[side].yaw });
  const swing = Math.min(door.maxAngle, 88), free = -h * ((door.thickness + door.width * Math.cos(swing * degree)) / 2 + .01);
  const onwards = by => planFootsteps({ skeleton, startPos: stop, startYaw: heading(stance.yaw), leftFoot: feet('left'), rightFoot: feet('right'), targetPos: out(free, through),
    waypoints: door.opens === 'pull' ? [out(free + h * by, -.38), out(free, .08)] : [], targetYaw: heading(0), seed: seed + 1, speed: Math.min(speed ?? 9, approach.speed ?? 9, door.opens === 'pull' ? .95 : 1.15), ...walker && { walker } });

  // The body at every fifteenth of a second, in the frame of the opening.
  const landed = approach.steps.at(-1).land, grasp = landed + LAND, reach = grasp - REACH, unlatch = grasp + CLOSE - .06;
  const inside = capsules => capsules.map(c => ({ ...c, a: new Vector3(...c.a).applyMatrix4(inward).toArray(), b: new Vector3(...c.b).applyMatrix4(inward).toArray(), radius: c.radius + CLOTH }));
  const shoulderBone = skeleton.getBoneByName('upperarm_' + hand[0]), sampled = (route, t) => {
    evaluateLocomotionPose(skeleton, route, t);
    return { capsules: inside(bodyCapsules(human).filter(c => !/_\d/.test(c.part))), shoulder: at(shoulderBone).applyMatrix4(inward) };
  };
  const track = route => Array.from({ length: Math.ceil(route.duration / STEP) + 1 }, (_, i) => sampled(route, Math.min(route.duration, i * STEP)));
  const one = track(approach);
  let passage, two;
  const mixed = (i, n) => {
    const a = one[Math.min(i, one.length - 1)], b = two[clamp(i - n, 0, two.length - 1)], w = ease((i - n) * STEP / MERGE);
    if (w === 0) return a;
    if (w === 1) return b;
    const lerp = (p, q) => p.map((x, j) => x + (q[j] - x) * w);
    return { shoulder: a.shoulder.clone().lerp(b.shoulder, w), capsules: a.capsules.map((c, j) => ({ ...c, a: lerp(c.a, b.capsules[j].a), b: lerp(c.b, b.capsules[j].b) })) };
  };

  // How the hand holds, found where it takes hold and then fixed to the handle.
  const natural = takeHandle(door, hand, one[Math.min(one.length - 1, Math.round(grasp / STEP))].shoulder, arms), toHandle = handleIn(door, 0).invert();
  // A knob turns the way in which the palm comes to look up.
  const sense = type === 'knob' ? k * h : 1;
  // And on the leaf: heights, ways to point the fingers, heel near or far.
  const limits = LEAF[door.opens], swapping = SWAP[door.opens], high = clamp(tall - .3, .9, 1.4);
  const flats = [high, clamp(height + .16, .8, 1.4)].flatMap(y => [0, -30, 30, -60, 60, -90, 90].flatMap(roll => [14, 38].map(off => ({ hold: onLeaf(door, y, roll, off, arms.palm), bent: Math.abs(roll) / 400 }))));
  const touch = new Vector3(flats[0].hold.position.x, high - .5 * arms.palm, flats[0].hold.position.z);
  let held = natural, flatly = flats[0].hold;
  const carry = (matrix, hold = held) => {
    const m = matrix.multiply(toHandle), turn = p => p.clone().transformDirection(m);
    return { position: hold.position.clone().applyMatrix4(m), fingerDir: turn(hold.fingerDir), palmNormal: turn(hold.palmNormal) };
  };
  // Between the two the hand comes off the leaf, for a pull past its edge.
  const goOver = (matrix, u) => {
    const w = ease(u), out = Math.sin(Math.PI * clamp(u)) ** 2, q = basis(held).slerp(basis(flatly), w), z = s > 0 ? -.03 : 0, x = s > 0 ? 0 : -h * .2;
    return carry(matrix, { position: held.position.clone().lerp(flatly.position, w).add(new Vector3(x * out, 0, z * out)), fingerDir: new Vector3(0, 0, 1).applyQuaternion(q), palmNormal: Y.clone().applyQuaternion(q) });
  };

  // The leaf over time: it speeds up and slows down once.
  const latched = type === 'pull_bar' ? grasp + CLOSE : unlatch + .72 * TURN;
  const length = arms.upper + arms.fore, search = room => {
    const found = [];
    for (let wait = 0; wait < 6; wait++) for (let n = Math.ceil(landed / STEP); n < Math.ceil(landed / STEP) + 30; n++) for (let span = door.opens === 'pull' ? 2.7 : 1.2; span < (door.opens === 'pull' ? 4.3 : 3.4); span += .15) {
      const open = latched + wait * .15, angle = t => swing * ease((t - open) / span), end = n + two.length;
      let least = Infinity, release = null, swap = null, strain = 0;
      for (let i = Math.floor(open / STEP); i <= end; i++) {
        const t = i * STEP, body = mixed(i, n), a = angle(t);
        if (release === null) {
          if (swap === null && a >= limits.from) swap = t;
          const flat = swap !== null && t > swap + swapping / 2, wrist = carry(handleIn(door, a), flat ? { ...flatly, position: touch } : held).position, away = Math.hypot(wrist.x - body.shoulder.x, wrist.y - body.shoulder.y, wrist.z - body.shoulder.z - tipped(tall)) / length;
          if (away > (flat ? t < swap + swapping ? 1.35 : 1.18 : type === 'knob' ? 1.24 : FAR) || a > limits.most) release = t;
          else strain += STEP * (Math.max(0, away - 1) * 4 + Math.max(0, .42 - away) * 4);
          if (release !== null && angle(release) < (last ? 10 : limits.least)) { least = -1; break; }
        }
        const { leaf, frame } = clearance(door, release === null ? body.capsules.map(lean) : body.capsules, a, release === null || t < release + .4 ? hand : null);
        least = Math.min(least, leaf, frame);
        if (least < room) break;
      }
      if (least >= room) found.push({ cost: n * STEP - landed + 1.1 * wait * .15 + .35 * span + strain + .08 * Math.max(0, limits.least + 5 - angle(release)), leaves: n * STEP, open, span, swap: swap ?? release, release });
    }
    return found;
  };
  // First with air to spare, then as close as people do in a narrow door.
  let found = [];
  for (const [by, room] of [[-.05, CLEAR], [.05, CLEAR], [-.05, CLEAR / 3], [.05, CLEAR / 3]]) {
    if (found.length || door.opens === 'push' && by > 0) continue;
    passage = onwards(by);
    two = track(passage);
    found = search(room);
  }
  if (!found.length) { restore(saved); throw new Tight('No way through this door without touching it. Give a wider door, a larger maxAngle or the other hand'); }
  found.sort((a, b) => a.cost - b.cost);

  const plan = { retreat: 1, leave: LEAVE * (door.opens === 'pull' ? .8 : 1), door, hand, stance: { x: stop.x, z: stop.z, yaw: door.yaw + stance.yaw }, approach, passage, skeleton, rig, saved, lean: (door.opens === 'push' ? [bow, bow + 5] : [bow, bow - 18]).map(a => a * degree), twist: s < 0 ? h * 16 * degree : 0, world };
  const setTimes = ({ leaves, open, span, swap, release }) => {
    // The handle is level again when the hand leaves it.
    const back = clamp(swap - unlatch - TURN, .12, .3), angleAt = t => swing * ease((t - open) / span), turnAt = t => sense * door.handle.turn * ease((t - unlatch) / TURN) * (1 - ease((t - swap + back) / back));
    Object.assign(plan, { leaves, events: { reach, arrive: landed, grasp, unlatch, open, swap: Math.min(swap, release), onLeaf: Math.min(swap + swapping, release), release, pass: 0 } });
    plan.leaf = t => ({ angle: angleAt(t), handle: turnAt(t) });
    plan.look = at({ matrixWorld: world.clone().multiply(handleIn(door, 0)) });
    // The hand comes from in front of the handle, a little higher, and opens
    // before it lands. It leaves the same way.
    plan.targets = t => {
      const weight = ease((t - reach) / (REACH - .08)) * (1 - ease((t - release - .06) / plan.leave));
      if (!(weight > 0)) return {};
      const { angle, handle } = plan.leaf(t);
      const after = Math.max(0, t - release), rate = (angleAt(release + 1e-3) - angleAt(release - 1e-3)) / 2e-3;
      // A hand that lets go moves on with the handle, and soon stops turning with it.
      const turnedBy = after ? angleAt(release) + rate * COAST * (1 - Math.exp(-after / COAST)) : angle;
      const over = (Math.min(t, release) - swap) / swapping, matrix = world.clone().multiply(handleIn(door, turnedBy, over > 0 ? 0 : handle));
      const goal = over > 0 ? goOver(matrix, over) : carry(matrix), on = over > .5, hold = on ? flatly : held;
      if (after) goal.position.add(at({ matrixWorld: world.clone().multiply(handleIn(door, angle)) })).sub(at({ matrixWorld: world.clone().multiply(handleIn(door, turnedBy)) }));
      const off = (1 - ease((t - grasp + .3) / .3)) + plan.retreat * ease((t - release) / .3);
      const away = on ? new Vector3(0, 0, -s).transformDirection(world.clone().multiply(leafIn(door, angle))).multiplyScalar(off * .075) : new Vector3(0, type === 'lever' ? .045 : type === 'knob' ? .02 : 0, -.06).transformDirection(world.clone().multiply(leafIn(door, angle))).multiplyScalar(off * .075);
      return { [hand]: { position: goal.position.add(away), fingerDir: goal.fingerDir, palmNormal: goal.palmNormal, weight, contact: 1, grasp: { ...hold.grasp, amount: ease((t - grasp + .06) / (CLOSE + .06)) * (1 - ease((t - release + .06) / .16)) * ease(Math.abs(t - swap - swapping / 2) / .26) },
        elbowPole: plan.elbow(t) } };
    };
    plan.elbow = t => {
      // The elbow goes out and back as the leaf comes closer.
      const back = ease((t - open - .1) / .5);
      const shoulder = at(shoulderBone), chest = turned(rig.spine[2].b).multiply(rig.spine[2].q.clone().invert());
      return shoulder.add(new Vector3(...(s < 0 ? [k * (1 - .3 * back), -.7 + .2 * back, -.5 - .8 * back] : [-.1 * k, -1, -.45])).applyQuaternion(chest));
    };
  };
  // A wrist cannot always follow the leaf as far as the arm could. Try how the
  // hand can lie on the handle, and let go when no way is left.
  const bar = type === 'lever' || type === 'pull_bar' && s < 0, axis = type === 'lever' ? new Vector3(1, 0, 0) : bar ? Y : new Vector3(0, 0, 1);
  const centre = type === 'lever' || bar ? spindle : natural.position.clone().addScaledVector(natural.fingerDir, arms.palm);
  if (type === 'knob') centre.set(spindle.x, spindle.y, spindle.z + .055 - KNOB.out);
  // A knob is round: the fingers close on it alike from every side.
  const holds = [0, -20, 20, -40, 40].flatMap(roll => (bar ? [0, -18, 18, -36, 36, -54, 54, -72] : type === 'knob' ? [0, -18, 18, -36, 36] : [0]).map(slant => [roll, slant]))
    .map(([roll, slant]) => ({ hold: { ...vary(natural, centre, axis, roll, slant), ...type === 'knob' && { grasp: natural.grasp } }, bent: (Math.abs(roll) + Math.abs(slant)) / 400 }));
  // How long each way to hold lasts, from one moment to another.
  const lasting = (list, from, to, slack, put) => {
    const ways = list.map(way => ({ ...way, until: to, worst: 0 }));
    for (let t = from; t < to + STEP / 2; t += STEP / 2) {
      poseBody(plan, t);
      const back = skeleton.bones.map(lent);
      for (const way of ways) {
        if (way.until < to) continue;
        put(way.hold);
        const done = solveHandChain(skeleton, hand, { ...plan.targets(t)[hand], grasp: undefined, weight: 1 });
        const arm = inside(bodyCapsules(human).filter(c => c.side === hand && /^(upper_arm|forearm)$/.test(c.part))), air = clearance(door, arm, plan.leaf(t).angle, null);
        restore(back);
        const { positionError, orientationError } = done;
        // Beyond some 160 degrees at the elbow nothing is left for the sway of the body.
        if (Math.min(air.leaf + slack, air.frame + .009) < 0 || positionError > .002 || orientationError > .1 || t > from + .5 && done.elbowFlex < .28) way.until = Math.min(t, to) - STEP / 2;
        else way.worst = Math.max(way.worst, orientationError);
      }
    }
    return ways.reduce((a, b) => b.until - b.bent - b.worst > a.until - a.bent - a.worst ? b : a);
  };
  const wrists = choice => {
    setTimes(choice);
    const one = lasting(holds, grasp, choice.swap, type === 'pull_bar' && s > 0 ? CLEAR : 0, hold => { held = hold; });
    held = one.hold;
    if (one.until < choice.swap) return { ...choice, hold: one.hold, flat: flatly, release: one.until, swap: one.until };
    const two = lasting(flats, choice.swap + swapping, choice.release, CLOTH, hold => { flatly = hold; });
    return { ...choice, hold: one.hold, flat: two.hold, release: Math.max(two.until, choice.swap) };
  };
  let best;
  for (const choice of found.filter((_, i) => i % 7 === 0).slice(0, 8)) {
    const now = wrists(choice), turned = swing * ease((now.release - now.open) / now.span);
    if (!best || turned > best.turned) best = { ...now, turned };
    if (turned >= limits.least) break;
  }
  if (best.turned < (last ? 8 : limits.least)) { restore(saved); throw new Tight('This hand cannot keep hold of the handle while the door opens. Try the other hand or another handle height'); }
  flatly = best.flat;
  held = best.hold;
  setTimes(best);
  const { events } = plan, end = Math.max(plan.leaves + passage.duration, events.open + best.span);
  // When the whole body is past the opening.
  events.pass = plan.leaves + STEP * two.findIndex(({ capsules }) => capsules.every(c => Math.min(c.a[2], c.b[2]) - c.radius > door.wall / 2));
  plan.duration = end;
  if (close === 'behind') {
    // The leaf falls shut by itself, as with a closer, once it meets nobody.
    const shut = 2.6, clear = from => { for (let t = from; t <= from + shut; t += STEP) if (clearance(door, mixed(Math.round(t / STEP), Math.round(plan.leaves / STEP)).capsules, swing * (1 - ease((t - from) / shut))).leaf < .06) return false; return true; };
    let from = Math.max(events.open + best.span, events.release + .3);
    while (from < end + STEP && !clear(from)) from += STEP;
    if (from >= end + STEP) { restore(saved); throw new RangeError('The door cannot close: walk further through'); }
    const opening = plan.leaf;
    plan.leaf = t => { const now = opening(t); return { ...now, angle: now.angle * (1 - ease((t - from) / shut)) }; };
    events.close = from; events.shut = from + shut;
    plan.duration = Math.max(end, from + shut);
  }
  // Then the arm goes back to its swing. Where the leaf or the frame would catch
  // it, the hand first draws back further from the handle.
  const late = Math.min(plan.duration, events.release + plan.leave + .25);
  let kept;
  for (const retreat of door.opens === 'pull' ? [2, 3.2, 1, 4.5] : [1, 2, 3.2, 0]) {
    plan.retreat = retreat;
    const arm = planArmMotion(skeleton, plan.targets, { from: Math.max(0, reach - .1), to: late, pose: t => poseBody(plan, t) });
    let air = Infinity;
    for (let t = reach; t < late + .4; t += STEP / 2) {
      poseBody(plan, t);
      if (t < late) arm.solve(t);
      const { leaf, frame } = clearance(door, inside(bodyCapsules(human).filter(c => c.side === hand && /^(upper_arm|forearm)$/.test(c.part))), plan.leaf(t).angle, null);
      air = Math.min(air, frame, leaf + (type === 'pull_bar' && s > 0 && t < events.release + .3 ? CLEAR : 0));
    }
    if (!kept || air > kept.air + .002) kept = { arm, retreat, air };
    if (air > 0) break;
  }
  plan.arm = kept.arm;
  plan.retreat = kept.retreat;
  restore(saved);
  plan.help = createHelperDriver(human);
  return { duration: plan.duration, events, hand, stance: plan.stance, door: t => plan.leaf(clamp(t, 0, plan.duration)), spec: door, own: plan };
}

// Pose the figure at `t` seconds. Returns how far the leaf is open and the handle
// is turned, in degrees, as createDoor(spec).set takes them.
export function evaluateDoor(human, { own }, t) {
  if (own?.skeleton !== human?.skeleton) throw new TypeError('Expected the figure and a plan that planDoor made for it');
  if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
  const time = clamp(t, 0, own.duration);
  poseBody(own, time);
  const { from, to } = own.arm;
  const hand = time > from && time < to ? own.arm.solve(time) : null;
  own.help();
  human.root.updateMatrixWorld(true);
  return { ...own.leaf(time), hand };
}
