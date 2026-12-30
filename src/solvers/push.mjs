// Poses a person who moves a thing on wheels, at any time of a push plan.
// Metres, newtons, seconds, radians. Method and sources: docs/pushing.md.
import { Quaternion, Vector3 } from 'three';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { evaluateLocomotionPose } from './footstep-pose.mjs';
import { solveFingerGrasp, solveHandChain, solveTwoHandTargets } from './hand-ik.mjs';
import { X, Z, face, poseLeg, rigFor, rotation, setWorld, sides } from './locomotion-rig.mjs';
import { pushPosture, restingWeight } from './push-force.mjs';
import { forearmTo, shouldersAt, tuck } from './push-plan.mjs';
import { kerbMoment, pressLever, tippingPull } from './push-kerb.mjs';

export { planPush } from './push-plan.mjs';
export { assessKerb, planKerb } from './push-kerb.mjs';
export { assessPush, attendantPush } from './push-force.mjs';

const sign = side => side === 'left' ? 1 : -1;
const at = b => b.getWorldPosition(new Vector3());
const soft = (x, limit) => limit * Math.tanh(x / limit);
// Share of the arm that the hands may use: the elbows keep a bend of 20°, or of
// 16° where they reach down for grips between the wheels.
const straight = ({ thing: { handles } }) => handles.inside ? .99 : .98;

// The thing alone at time t. A crowd or a still can use this without a figure.
export function samplePushedThing(plan, t) {
  if (!plan.parts) return placeThing(plan, t);
  const { part, time, from, tip } = kerbMoment(plan, t);
  return placeThing(part, time, from, tip);
}

function placeThing({ thing, route, read, lie, trails, tip }, t, from = 0, tipped = 0) {
  const { fixed, casters } = thing.wheels, s = read.position(t), p = route.at(s), roll = lie.roll(s);
  const pitch = Math.max(lie.pitch(s), tip?.(s) || -Infinity, tipped || -Infinity);
  // Positive pitch lifts the front, positive roll lifts the left side.
  const quaternion = face(p.yaw).multiply(rotation(X, -pitch)).multiply(rotation(Z, roll));
  const position = new Vector3(p.x, lie.height(s) + fixed.r, p.z).sub(new Vector3(0, fixed.r, fixed.z).applyQuaternion(quaternion));
  const turned = p.yaw - route.at(0).yaw, wheels = {}, distance = from + s;
  for (const side of sides) {
    wheels['fixed_' + side] = { spin: (distance + sign(side) * fixed.x * turned) / fixed.r, steer: 0 };
    if (casters) wheels['caster_' + side] = { spin: distance / casters.r, steer: trails[side](s) };
  }
  return { position, quaternion, yaw: p.yaw, pitch, roll, distance, speed: read.speed(t), wheels };
}

// Hand round a handle, in the frame of the thing. A grip lies aslant in the
// palm, more so the lower it is. A bar leaves the angle round it free, so the
// hand goes where the wrist suits the forearm that arrives.
export function gripFrame({ handles }, hold, side, forearm, palm) {
  const k = sign(side), dip = Math.atan2(-forearm.y, forearm.z), slant = clamp(Math.max(24 * degree + .5 * dip, dip - 19 * degree), .3, 1.45);
  const dir = new Vector3(-.10 * k, -Math.sin(slant), Math.cos(slant)), normal = new Vector3(-.94 * k, -.34, 0);
  if (handles.type === 'bar') {
    // Wrist extended by 18°, palm on top of the bar and behind it. The fingers
    // slant along the bar, which keeps them side by side.
    const fall = clamp(dip, -.4, 1.35) - 18 * degree;
    dir.set(-.20 * k, -Math.sin(fall), Math.cos(fall));
    normal.set(0, -Math.cos(fall), -Math.sin(fall));
  }
  dir.normalize();
  normal.addScaledVector(dir, -normal.dot(dir)).normalize();
  const across = handles.type === 'bar', out = handles.radius + (across ? .024 : .017), on = (across ? .75 : .92) * palm;
  const wrist = new Vector3(k * (hold.length === 1 && across ? .4 : 1) * handles.x, handles.y, handles.z).addScaledVector(dir, -on).addScaledVector(normal, -out);
  // `bar` is where it lies in the hand, so that each finger closes on it.
  return { wrist, dir, normal, ...across && { bar: { at: [0, out, on], axis: [dir.clone().cross(normal).x, normal.x, dir.x] } } };
}

// A thing that runs ahead takes the shoulders along before the arms are quite
// straight: the wanted lean, or the least that still reaches, joined smoothly.
function reachingLean(part, { pelvis, pelvisYaw }, object, lean, crouch) {
  const { arms, thing: { handles }, grip, holding } = part, most = straight(part) * (arms.upper + arms.fore), turned = face(-pelvisYaw), low = -.35;
  const least = Math.max(...holding.map(side => {
    const k = sign(side), hand = new Vector3(k * (handles.x + (handles.type === 'bar' ? 0 : .04)), handles.y + grip.up, handles.z - grip.back).applyQuaternion(object.quaternion).add(object.position)
      .sub(pelvis).applyQuaternion(turned);
    // The shoulder moves with the arm.
    const short = a => { const { y, z } = shouldersAt(arms, a, crouch), up = hand.y - y, on = hand.z - z, own = arms.shift({ x: 0, y: up, z: on }); return Math.hypot(hand.x - k * arms.half, up - own.y + .006, on - own.z) - most; };
    let [a, b] = [low, .6];
    if (short(a) <= 0) return a;
    for (let i = 0; i < 16; i++) { const mid = (a + b) / 2; if (short(mid) > 0) a = mid; else b = mid; }
    return b;
  }));
  const w = 1.1 * degree, d = (lean - least) / w;
  return d > 30 ? lean : least + w * Math.log1p(Math.exp(d));
}

// The rest of that lean, from the shoulders as they are: sway and a turn of the
// chest take one of them back.
function missingLean(skeleton, rig, part, object) {
  restShoulders(skeleton);
  const { thing, holding, arms } = part, back = object.quaternion.clone().invert(), girdle = shoulderGirdle(skeleton), chest = girdle.chestTurn(new Quaternion()).invert().multiply(object.quaternion);
  const over = Math.max(...holding.map(side => {
    const joint = () => at(rig[side].arm.b).sub(object.position).applyQuaternion(back), shoulder = joint(), k = sign(side);
    let hand = gripFrame(thing, holding, side, new Vector3(0, -.5, 1), arms.palm);
    hand = gripFrame(thing, holding, side, forearmTo(shoulder, hand.wrist, arms, k), arms.palm).wrist;
    // The shoulder moves with the arm.
    girdle.set(side, girdle.rhythm(side, girdle.aim(side, hand.clone().sub(shoulder).normalize().applyQuaternion(chest)), girdle.controls[side[0]]));
    return hand.distanceTo(joint());
  })) - straight(part) * (arms.upper + arms.fore), w = .006;
  // Above grips between the wheels a lean brings the shoulders less near.
  return w * Math.log1p(Math.exp(clamp(over / w, -30, 30))) / ((thing.handles.inside ? .6 : .9) * arms.trunk);
}

function stoop({ pelvis: { b } }, { arms, grip, thing: { handles } }, body, object, share) {
  const hand = new Vector3(0, handles.y + grip.up, handles.z - grip.back).applyQuaternion(object.quaternion).add(object.position);
  const deep = body.pelvis.y + arms.trunk - hand.y - .86 * (arms.upper + arms.fore);
  // Joins smoothly where the arms begin to be too short.
  lower(b, body, share * Math.min(.16, .012 * Math.log1p(Math.exp(clamp(deep / .012, -30, 30)))));
}

function lower(b, body, down) {
  body.pelvis.y -= down;
  b.position.copy(b.parent.worldToLocal(body.pelvis.clone()));
  b.updateWorldMatrix(true, true);
}

// Hips tip with the trunk, the chest faces the handles, the head stays level.
function poseTrunk(rig, body, object, lean, look, crouch) {
  const bend = tuck(lean, crouch);
  const { pelvis, spine, neck, head } = rig, level = face(body.pelvisYaw);
  const before = pelvis.b.getWorldQuaternion(new Quaternion()).multiply(pelvis.q.clone().invert());
  const hips = level.clone().multiply(rotation(X, bend.hips)).multiply(level.clone().invert()).multiply(before);
  setWorld(pelvis, hips);
  pelvis.b.updateWorldMatrix(true, true);
  for (const side of sides) {
    const foot = body.feet[side];
    rig[side].hip.b.getWorldPosition(foot.hip);
    poseLeg(rig[side], foot, body.yaw);
  }
  const chestYaw = body.pelvisYaw + soft(object.yaw + .3 * (body.chestYaw - body.yaw) - body.pelvisYaw, 24 * degree);
  const chest = face(chestYaw).multiply(rotation(X, bend.chest));
  spine.forEach((link, i) => setWorld(link, hips.clone().slerp(chest, (i + 1) / spine.length)));
  if (neck && head) {
    let yaw = body.headYaw, pitch = 5 * degree + .12 * lean;
    if (look) {
      // The eyes do the last third.
      const to = look.clone().sub(at(head.b)), aside = Math.atan2(-to.x, to.z) - chestYaw;
      yaw = chestYaw + clamp(.7 * Math.atan2(Math.sin(aside), Math.cos(aside)), -1, 1);
      pitch = clamp(.7 * Math.atan2(-to.y, Math.hypot(to.x, to.z)), -.5, .75);
    }
    const ahead = face(yaw).multiply(rotation(X, pitch));
    setWorld(neck, chest.clone().slerp(ahead, .4));
    setWorld(head, ahead);
  }
  pelvis.b.updateWorldMatrix(true, true);
  return chestYaw;
}

// The arms start from shoulders at rest, whatever the frame before did.
// `controls` for each side are those of `shoulderGirdle`.
const hanging = new Vector3(0, -1, 0);
export function restShoulders(skeleton, controls = {}) {
  const girdle = shoulderGirdle(skeleton);
  for (const side of sides) girdle.set(side, girdle.rhythm(side, girdle.aim(side, hanging), { ...girdle.controls[side[0]], ...controls[side] }));
}

// Targets for the hands on the handles, for shoulders as they are.
export function handleTargets(rig, { thing, holding, arms }, object, squeeze = 0) {
  const back = object.quaternion.clone().invert(), targets = {};
  const world = p => p.clone().applyQuaternion(object.quaternion);
  // The fingers open to take in the brake lever, then close it on the grip.
  const radius = thing.handles.radius + .020 * smooth(squeeze / .3) - .009 * smooth((squeeze - .3) / .7);
  for (const side of holding) {
    const k = sign(side), joint = at(rig[side].arm.b), shoulder = joint.clone().sub(object.position).applyQuaternion(back);
    let hand = gripFrame(thing, holding, side, new Vector3(0, -.5, 1), arms.palm);
    // The wrist moves only a few millimetres after the first pass.
    for (let i = 0; i < 2; i++) hand = gripFrame(thing, holding, side, forearmTo(shoulder, hand.wrist, arms, k), arms.palm);
    targets[side] = { position: world(hand.wrist).add(object.position), palmNormal: world(hand.normal), fingerDir: world(hand.dir),
      grasp: { type: 'cylinder', radius, bar: hand.bar }, elbowPole: joint.add(world(new Vector3(.22 * k, -.35, -.3))) };
  }
  return targets;
}

function holdHandles(skeleton, rig, part, object, squeeze) {
  restShoulders(skeleton);
  const { holding } = part, targets = handleTargets(rig, part, object, squeeze), options = { spine: false };
  const hands = holding.length === 2 ? solveTwoHandTargets(skeleton, targets.left, targets.right, options) : { [holding[0]]: solveHandChain(skeleton, holding[0], targets[holding[0]], options) };
  if (squeeze) for (const side of holding) keepThumb(skeleton, side, targets[side].grasp, part.thing.handles.radius);
  return hands;
}

// The fingers work a brake lever, and the thumb stays round the grip.
function keepThumb(skeleton, side, open, radius) {
  const thumb = skeleton.bones.filter(b => b.name.startsWith('thumb_') && b.name.endsWith('_' + side[0]));
  solveFingerGrasp(skeleton, side, { ...open, radius });
  const round = thumb.map(b => b.quaternion.clone());
  solveFingerGrasp(skeleton, side, open);
  thumb.forEach((b, i) => { b.quaternion.copy(round[i]); b.updateWorldMatrix(false, true); });
}

// How far the brake levers are drawn, 0 to 1: for the last metre before a stop
// and down a slope. In between the arms alone hold a light frame back.
function braking({ thing, read, duration, resist }, time, effort) {
  if (!thing.brake) return 0;
  const s = read.position(time), left = read.position(duration + 5) - s;
  return clamp((-effort - 1) / 9, 0, 1) * Math.max(smooth((1.2 - left) / .4) * smooth((s - .3) / .3), smooth(-resist(s) / 4));
}

// Where a free hand holds something to look at or to drink from, in front of
// the chest: metres ahead of the breastbone, below the shoulders and outwards.
// A target for `solveHandChain`.
export function chestTarget(skeleton, side, { ahead = .33, below = .16, aside = .03, grasp = { type: 'cylinder', radius: .034 } } = {}) {
  const rig = rigFor(skeleton), k = sign(side), [a, b] = [at(rig.left.arm.b), at(rig.right.arm.b)], across = a.clone().sub(b).setY(0).normalize();
  const forward = new Vector3(-across.z, 0, across.x), way = (x, y, z) => across.clone().multiplyScalar(k * x).addScaledVector(forward, z).setY(y).normalize();
  const position = a.lerp(b, .5).addScaledVector(forward, ahead * rig.legLength / .82).addScaledVector(across, k * (aside + .05));
  position.y -= below * rig.legLength / .82;
  return { position, palmNormal: way(-.35, .72, -.6), fingerDir: way(-.42, .62, .5), grasp };
}

// `look` is a point in the world to turn the head to, such as a phone in the
// free hand.
export function evaluatePush(skeleton, plan, t, { look } = {}) {
  if (!Number.isFinite(t)) throw TypeError('Expected time in seconds');
  const clock = Math.max(0, t), moment = plan.parts ? kerbMoment(plan, clock) : { part: plan, time: clock }, { part, time, foot } = moment;
  const { thing, pusher, read, holding } = part;
  const body = evaluateLocomotionPose(skeleton, part.walk, time), rig = rigFor(skeleton), object = placeThing(part, time, moment.from, moment.tip);
  const pull = foot === undefined ? 0 : tippingPull(plan, foot), effort = read.effort(time) + pull, push = read.force(time) + pull;
  if (foot !== undefined) pressLever(skeleton, plan, body, object, foot);
  // Handles that tip back come down. The knees give to follow them and the
  // trunk stays upright, clear of the head in front.
  const tipped = part.tip || moment.tip ? smooth(object.pitch / (15 * degree)) : 0;
  if (tipped) stoop(rig, part, body, object, tipped);
  // Holding back, people sit into it: softer knees and a rounder back.
  const sit = (1 - tipped) * smooth(-effort / (.09 * pusher.weight));
  // So do people who stoop to low grips, a little.
  const bowed = part.stoop > 0 ? .006 * smooth(part.stoop / (12 * degree)) * (1 - sit) : 0;
  if (sit || bowed) lower(rig.pelvis.b, body, (.036 * sit + bowed) * rig.legLength);
  const crouch = tipped + .45 * sit;
  let lean = reachingLean(part, body, object, (1 - .7 * tipped) * pushPosture(effort, thing.handles.y, part.reach, thing, pusher).lean + (part.stoop ?? 0), crouch);
  const { b } = rig.pelvis, hips = b.quaternion.clone();
  poseTrunk(rig, body, object, lean, look, crouch);
  lean += missingLean(skeleton, rig, part, object);
  b.quaternion.copy(hips);
  b.updateWorldMatrix(true, true);
  const chestYaw = poseTrunk(rig, body, object, lean, look, crouch), squeeze = braking(part, time, effort), hands = holdHandles(skeleton, rig, part, object, squeeze);
  rig.pelvis.b.updateWorldMatrix(true, true);
  const couple = holding.length === 2 ? read.couple(time) : 0, share = push / holding.length, along = object.distance - (moment.from ?? 0);
  return { ...body, time: clock, thing: object, chestYaw, lean, hands, squeeze,
    // Newtons along the handles, forwards and up positive. Turning right takes
    // more from the left hand.
    force: { push, effort, up: part.lift(along) - restingWeight(push, thing, pusher), resistance: part.resist(along),
      ...Object.fromEntries(holding.map(side => [side, share + sign(side) * couple])) } };
}
