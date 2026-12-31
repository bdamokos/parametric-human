// Walk with something in the hands: a suitcase or a tote in one hand or one in
// each, or a box before the body, with any pack or bag that is worn as well.
// The walk is that of carried-load.mjs. Here the hands close round the handles,
// the arms stay straight under the weight and clear of the legs, and every
// thing hangs plumb from the hand that has it.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { CARRIED_THINGS } from '../shared/carried-things.mjs';
import { contactSurfaces } from '../shared/cloth.mjs';
import { expectNumbers } from '../shared/options.mjs';
import { unposed } from '../shared/own-geometry.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { checkTime, dimensions, fitHand, hold, pair } from './activity-pose.mjs';
import { roomForArms } from './arm-room.mjs';
import { carriedLoad } from './carried-load.mjs';
import { sign } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps } from './footstep-pose.mjs';
import { lend } from './loan.mjs';
import { face, rotation, setWorld, sides, X, Y, Z } from './locomotion-rig.mjs';

export { CARRIED, carriedLoad } from './carried-load.mjs';

// Air between a leg and what hangs beside it, and the width over which an arm
// starts to give way, in metres. The most it goes out for that, in radians.
const AIR = .012, GIVE = .02, OUT = .34;
// Share of the swing of the arm that the thing in the hand takes part in.
const PENDULUM = .35;
// Room under a thing in the hand, in metres: the least that a walk may leave, and
// how far before and behind it a riser already counts. The most that an elbow
// bends to make that room, and the time in which it does so.
const ROOM = .04, RISER = .03, BEND = 1.9, RAISE = .6, TICK = .05;
// What that bend is worth, as a share of the arm.
const LIFT = .38;

function readThing({ item = 'suitcase', size }) {
  const own = typeof item === 'string' ? CARRIED_THINGS[item] : item;
  if (!own) throw new RangeError(`Unknown thing ${item}. Expected ${Object.keys(CARRIED_THINGS).join(', ')}`);
  const thing = { ...own, ...size && { size } };
  if (!(thing.size?.every(n => n > 0 && n < 1.2) && thing.grip > 0 && thing.radius >= .005 && thing.radius <= .025)) throw new RangeError('Expected a thing as { size: [length, height, thickness], grip: metres of the handle over the top, radius: .005 to .025 }');
  return thing;
}

// How far the body and its clothes reach to one side of the hips, between two
// heights over the floor and near the arm, with the arms left out. A figure at
// rest stands astride: the legs come in until the feet stand `half` from the middle.
function reachBeside(rig, side, low, high, along, half) {
  const { skeleton } = rig.pelvis, k = sign(side), { scale } = rig, v = new Vector3(), arms = new Set(skeleton.bones.flatMap(({ name }, i) => /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(name) ? [i] : []));
  const place = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.findIndex(bone => bone.name === name)].clone().invert());
  const middle = place('pelvis').x, hip = place('thigh_' + side[0]), ankle = place('foot_' + side[0]), at = hip.z, splay = k * (ankle.x - middle) * scale - half;
  let most = 0;
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    if (mesh.skeleton !== skeleton) continue;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      unposed(mesh, i, v).applyMatrix4(mesh.bindMatrix);
      const x = k * (v.x - middle) * scale - splay * Math.max(0, Math.min(1, (hip.y - v.y) / (hip.y - ankle.y)));
      if (x <= most || v.y * scale < low || v.y * scale > high || Math.abs(v.z - at) * scale > along) continue;
      let own = 0;
      for (let j = 0; j < 4; j++) if (arms.has(skinIndex.getComponent(i, j))) own += skinWeight.getComponent(i, j);
      if (own < .3) most = x;
    }
  }
  return most;
}

const shoulderHeight = ({ pelvis: { skeleton }, scale }, side) => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.findIndex(bone => bone.name === 'upperarm_' + side[0])].clone().invert()).y * scale;

// A hand on a strap: how far below the shoulder, as a share of the leg, how far the
// middle of the fist is off the strap in metres, and how it turns out and slants up.
const STRAP = .14, AHEAD = .02, OUTWARD = .3, SLANT = .65;
// Where the strap of a worn bag runs down the chest before one shoulder: a point
// and its direction, in the frame of the ribcage as the figure was fitted.
function strapBefore(rig, side) {
  const { skeleton } = rig.pelvis, k = sign(side), { scale } = rig, bone = name => skeleton.bones.findIndex(bone => bone.name === name), v = new Vector3();
  const shoulder = v.clone().setFromMatrixPosition(skeleton.boneInverses[bone('upperarm_' + side[0])].clone().invert()), level = shoulder.y - STRAP * rig.legLength / scale, found = [];
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    if (!/^Accessory_.*_strap_/.test(mesh.name)) continue;
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      unposed(mesh, i, v).applyMatrix4(mesh.bindMatrix);
      if (v.z > shoulder.z + .03 && k * v.x > -.02 && Math.abs(v.y - level) < .03) found.push(v.clone());
    }
  }
  if (found.length < 6) return null;
  const middle = found.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(found.length);
  let spread = 0;
  const along = new Vector3();
  for (const p of found) {
    const up = p.y - middle.y;
    spread += up * up;
    along.addScaledVector(p.sub(middle), up);
  }
  const back = skeleton.boneInverses[bone('spine_03')];
  return { point: middle.applyMatrix4(back), along: along.divideScalar(spread || 1).normalize().transformDirection(back) };
}

/**
 * Plan a walk with things in the hands. `loads` lists them as for
 * `carriedLoad`: `{ as: 'hand', side, share, item }` with an `item` of
 * `CARRIED_THINGS` or a record like them, `{ as: 'box', share, size }`, and
 * whatever is worn. `holds: 'left'`, `'right'` or `'both'` on a worn bag closes
 * these hands round its straps. The other options are those of `planFootsteps`.
 */
export function planCarrying({ skeleton, loads, ...route }) {
  const list = [loads ?? []].flat(), held = {}, straps = {};
  let box = null;
  for (const { as, side = 'right', share, item, size, holds } of list) {
    if (holds !== undefined && (!['left', 'right', 'both'].includes(holds) || as === 'hand' || as === 'box')) throw new RangeError('Expected left, right or both hands on the straps of a worn bag');
    for (const which of sides) if (holds === which || holds === 'both') straps[which] = null;
    if (as === 'hand') {
      if (held[side]) throw new RangeError('One hand carries one thing');
      held[side] = { side, share, thing: readThing({ item, size }) };
    }
    if (as === 'box') box = { share, size };
  }
  if (box && (held.left || held.right || Object.keys(straps).length)) throw new RangeError('A box takes both hands');
  for (const side in straps) if (held[side]) throw new RangeError('One hand carries one thing');
  const body = dimensions(skeleton), { rig, length: L } = body;
  for (const side in straps) if (!(straps[side] = strapBefore(rig, side))) throw new RangeError(`No strap runs down the chest before the ${side} shoulder`);
  const carrying = carriedLoad(list.map(({ item, size, holds, ...load }) => load), { always: true }), busy = Object.fromEntries(Object.keys(straps).map(side => [side, false]));
  const steps = () => planFootsteps({ ...route, skeleton, carrying, ...(box || straps.left && straps.right) ? { armSwing: false } : straps.left || straps.right ? { armSwing: busy } : {} });
  let walk = steps();
  // Arms that hang free keep clear of the bags that are worn.
  const free = box ? [] : sides.filter(side => !(side in straps) && !held[side]), room = walk.steps.length > 2 && free.length ? roomForArms(rig, walk, free) : {};
  for (const side of free) if (room[side]) {
    const arm = carrying.gait[side], { swing, back, out } = room[side];
    arm.swing *= swing;
    arm.back += back;
    arm.out += out;
  }
  if (free.some(side => room[side])) walk = steps();
  const plan = { ...body, walk, duration: walk.duration, held: Object.values(held), box: null, straps: Object.entries(straps).map(([side, strap]) => ({ side, ...strap, fit: fitHand(rig, side, .012) })) };
  for (const own of plan.held) {
    const { thing: { size: [length, height, thick], grip, radius }, side } = own;
    own.fit = fitHand(rig, side, radius);
    // An arm that hangs straight down, in the resting place of the shoulder.
    const top = shoulderHeight(rig, side) - plan.arm - rig.legLength * .09 - grip;
    if (top - height + LIFT * plan.arm < ROOM) throw new RangeError('This thing is too tall to carry by its handle');
    // The foot that swings goes round the other one about as wide as it stands.
    own.besideAt = bend => reachBeside(rig, side, top - height, top + LIFT * plan.arm * Math.min(1, bend / BEND), length / 2, walk.stanceWidth / 2 + .025 * L) + thick / 2 + AIR;
    own.beside = own.besideAt(0);
  }
  if (box) {
    const [width, height, depth] = box.size ?? [.51 * L, .31 * L, .34 * L];
    expectNumbers({ width, height, depth }, 'the box');
    if (width < .36 * L || width > .68 * L || height < .12 * L || height > .44 * L || depth < .2 * L || depth > .46 * L) throw new RangeError('This box does not fit between the hands');
    plan.box = { share: box.share, size: new Vector3(width, height, depth), fits: pair(side => fitHand(rig, side)) };
  }
  return plan;
}

// The lengths of an arm and the bend of its elbow as it is.
function bendOf({ arm, forearm, hand }) {
  const [shoulder, elbow, wrist] = [arm, forearm, hand].map(({ b }) => b.getWorldPosition(new Vector3())), upper = elbow.clone().sub(shoulder), lower = wrist.clone().sub(elbow);
  return { a: upper.length(), b: lower.length(), bend: upper.angleTo(lower), line: wrist.sub(shoulder) };
}

// Bend the elbow further by `more` and take it back, so that the hand comes up
// along the line from the shoulder that it was on.
function raiseHand({ arm, forearm, hand }, more) {
  const turnOf = ({ b, q }) => b.getWorldQuaternion(new Quaternion()).multiply(q.clone().invert()), place = ({ b }) => b.getWorldPosition(new Vector3());
  const upper = turnOf(arm), lower = turnOf(forearm), shoulder = place(arm), elbow = place(forearm), wrist = place(hand);
  const flex = new Quaternion().setFromAxisAngle(X.clone().applyQuaternion(upper), -more);
  const bent = wrist.clone().sub(elbow).applyQuaternion(flex).add(elbow).sub(shoulder).normalize();
  const back = new Quaternion().setFromUnitVectors(bent, wrist.sub(shoulder).normalize());
  setWorld(arm, back.clone().multiply(upper));
  arm.b.updateWorldMatrix(false, true);
  setWorld(forearm, back.multiply(flex).multiply(lower));
  arm.b.updateWorldMatrix(false, true);
}

// How much further the elbow bends at every moment of the walk to keep a thing off
// stairs, kerbs and slopes, or a tall one off the floor. The arm is up before the
// first tread and stays up until the last one, as the most of what a moment before
// and after asks for. Worked out once, in order, so that any second can come first.
function raises(plan, own, { pose, duration }) {
  const { walk, rig } = plan, count = Math.ceil(duration / TICK), arm = rig[own.side], { size: [length, height, thick], grip } = own.thing, need = [];
  const p = new Vector3(), rows = Math.ceil(length / .04), reach = length + 2 * RISER;
  for (let i = 0; i <= count; i++) {
    const frame = pose(Math.min(duration, i * TICK)), { position, quaternion } = hangFrom(plan, own, frame, 0);
    const floor = walk.ground ? null : Math.min(...sides.map(side => frame.feet[side].ankle.y - rig[side].height));
    let gap = Infinity;
    for (let j = 0; j <= rows; j++) for (const x of [-.5, .5]) {
      p.set(x * thick, -grip - height, (j / rows - .5) * reach).applyQuaternion(quaternion).add(position);
      gap = Math.min(gap, p.y - (floor ?? walk.ground.height(p.x, p.z)));
    }
    const { a, b, bend, line } = bendOf(arm), left = line.length() - Math.max(0, ROOM - gap) * line.length() / Math.max(1e-6, -line.y);
    need.push(gap >= ROOM ? 0 : Math.min(BEND, Math.max(0, Math.acos(Math.max(-1, (left * left - a * a - b * b) / (2 * a * b))) - bend)));
  }
  if (!need.some(more => more > 0)) return { all: [] };
  const wide = Math.round(RAISE / TICK);
  // Higher up it may meet the hips.
  return { all: need.map((_, i) => Math.max(...need.slice(Math.max(0, i - wide), i + wide + 1))), beside: Math.max(own.beside, own.besideAt(Math.max(...need))) };
}

function raiseAt(all, seconds) {
  const wide = Math.round(RAISE / TICK), x = seconds / TICK;
  let sum = 0;
  if (all.length) for (let i = Math.ceil(x - wide); i <= x + wide; i++) sum += all[Math.max(0, Math.min(all.length - 1, i))] * (1 + Math.cos(Math.PI * (x - i) / wide)) / (2 * wide);
  return sum;
}

// Zero far below, the difference far above, without a corner between them.
const over = x => x <= -GIVE ? 0 : x >= GIVE ? x : (x + GIVE) ** 2 / (4 * GIVE);

function hangFrom(plan, own, frame, raise, beside = own.beside) {
  const { rig } = plan, { skeleton } = rig.pelvis, { side, fit } = own, k = sign(side), { arm, forearm, hand } = rig[side];
  const place = link => link.b.getWorldPosition(new Vector3());
  const facing = face(frame.yaw), out = X.clone().applyQuaternion(face(frame.pelvisYaw)).multiplyScalar(k), ahead = Z.clone().applyQuaternion(facing);
  const shoulder = place(arm), swing = place(hand).sub(shoulder), pitch = -PENDULUM * Math.atan2(swing.dot(ahead), -swing.y);
  if (raise > 0) raiseHand(rig[side], raise);
  // The handle runs along the way, the palm faces the leg and the fingers point down.
  const turn = facing.clone().multiply(rotation(X, pitch)).multiply(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(0, 0, -k), new Vector3(k, 0, 0), new Vector3(0, -1, 0))));
  const wrist = fit.position.clone().applyQuaternion(turn), bar = () => place(hand).sub(wrist);
  const near = bar().sub(frame.pelvis).dot(out), apart = Math.min(OUT, over(beside - near) / place(hand).distanceTo(shoulder));
  if (apart > 0) {
    // The whole arm goes out from the shoulder.
    const own = arm.b.getWorldQuaternion(new Quaternion()).multiply(arm.q.clone().invert());
    setWorld(arm, new Quaternion().setFromAxisAngle(ahead, k * apart).multiply(own));
  }
  if (apart > 0 || raise > 0) shoulderGirdle(skeleton).drive(side[0]);
  arm.b.updateWorldMatrix(true, true);
  setWorld({ ...hand, q: new Quaternion() }, turn.clone().multiply(fit.turn));
  const model = handModel(skeleton, side), chain = model.hinges.map(h => h.bone), free = chain.map(b => b.quaternion.clone());
  model.apply(fit.values);
  lend(skeleton, chain, free);
  hand.b.updateWorldMatrix(true, true);
  return { side, thing: own.thing, position: bar(), quaternion: facing.multiply(rotation(X, pitch)), apart, elbow: place(forearm) };
}

function holdBefore({ rig, arm, shoulders, box: { size, fits, share } }, frame) {
  const orientation = face(frame.chestYaw), center = shoulders().addScaledVector(Z.clone().applyQuaternion(orientation), .31 * arm + .5 * size.z);
  center.y -= arm * (.58 + .14 * share);
  const force = new Vector3(0, -.5 * 70 * 9.81 * share, 0), hands = {};
  for (const side of sides) {
    const k = sign(side), palm = center.clone().addScaledVector(X.clone().applyQuaternion(orientation), k * .5 * size.x).addScaledVector(Y, -.105 * size.y);
    const pole = palm.clone().add(new Vector3(k * .13, -.15, -.4).applyQuaternion(orientation));
    hands[side] = hold(rig, side, fits[side], palm, orientation.clone().multiply(rotation(X, .06)), pole, force);
  }
  return { size, position: center, quaternion: orientation, hands };
}

// A fist round the webbing with the thumb up: the back of the hand looks ahead
// and the fingers go across the strap and a little up, as the forearm comes.
function holdStrap({ rig }, { side, point, along, fit }) {
  const { skeleton } = rig.pelvis, k = sign(side), chest = skeleton.getBoneByName('spine_03'), ribs = rig.spine[2].b.getWorldQuaternion(new Quaternion()).multiply(rig.spine[2].q.clone().invert());
  const up = along.clone().transformDirection(chest.matrixWorld), out = new Vector3(k * OUTWARD, 0, 1).applyQuaternion(ribs);
  out.addScaledVector(up, -out.dot(up)).normalize();
  // In the frame of the grip the bar runs along X, the palm looks down and the fingers point along Z.
  const fingers = new Vector3(-k, 0, 0).applyQuaternion(ribs);
  fingers.addScaledVector(out, -fingers.dot(out)).normalize().applyAxisAngle(out, -k * SLANT);
  const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(out.clone().cross(fingers), out, fingers));
  const center = chest.localToWorld(point.clone()).addScaledVector(out, AHEAD);
  const pole = rig[side].arm.b.getWorldPosition(new Vector3()).add(new Vector3(k * .12, -.4, -.12).applyQuaternion(ribs));
  return { side, ...hold(rig, side, fit, center, turn, pole) };
}

/**
 * Pose `skeleton` at `seconds` of a plan of `planCarrying`. Adds `things`, one for
 * each hand that carries, with the `position` of the middle of its handle and its
 * `quaternion`, and `box` with its centre. Metres in the world, length along +Z.
 */
export function evaluateCarrying(skeleton, plan, seconds, along) {
  if (!along) checkTime(skeleton, plan, seconds);
  // Somebody who stumbles goes `along` another way for its `duration`: `pose(t)` puts the body there and
  // tells what a walk does. How far the things come up is kept in `memo`.
  const { memo, ...way } = along ?? { pose: t => evaluateLocomotionPose(skeleton, plan.walk, t), duration: plan.duration, memo: plan.raises ??= [] };
  const up = plan.held.map((own, i) => memo[i] ??= raises(plan, own, way)), frame = way.pose(seconds);
  const things = plan.held.map((own, i) => hangFrom(plan, own, frame, raiseAt(up[i].all, seconds), up[i].beside)), box = plan.box && holdBefore(plan, frame);
  const straps = plan.straps.map(own => holdStrap(plan, own));
  plan.rig.pelvis.b.updateWorldMatrix(true, true);
  return { ...frame, things, box, straps };
}
