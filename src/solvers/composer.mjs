import { Quaternion, Vector3 } from 'three';
import { motionStates, wornLevels } from '../shared/cloth.mjs';
import { poseWalk } from './footstep-pose.mjs';
import { armChain, gripTarget, solveFingerGrasp, solveHandChain, solveTwoHandTargets } from './hand-ik.mjs';
import { poseLeg, rigFor } from './locomotion-rig.mjs';
import { clamp } from './footstep-plan.mjs';
import { applyHead, applyTorso, applyTuck, aimHead, ease, routeFrame, shiftPelvis } from './motion-regions.mjs';

const channels = ['lowerBody', 'torso', 'head', 'gaze', 'leftHand', 'rightHand'];
const sides = ['left', 'right'];
const handName = side => side + 'Hand';
const byPriority = (a, b) => a.priority - b.priority || a.start - b.start || a.index - b.index;
const sample = (value, frame) => typeof value === 'function' ? value(frame) : value;
const mix = (a, b, weight) => a + weight * (b - a);
const vector = value => value?.isVector3 ? value.clone() : new Vector3(...value);
const at = bone => bone.getWorldPosition(new Vector3());
const turn = bone => bone.getWorldQuaternion(new Quaternion());

function heldTransform(attachment, position, quaternion) {
  const { transform, wrist, orientation } = attachment;
  const delta = quaternion.clone().multiply(orientation.clone().invert());
  return {
    position: vector(transform.position).sub(wrist).applyQuaternion(delta).add(position).toArray(),
    rotation: delta.multiply(new Quaternion().fromArray(transform.rotation)).normalize().toArray(),
  };
}

function finite(value, name) {
  if (!Number.isFinite(value)) throw new TypeError('Expected finite ' + name);
  return value;
}

function readTask(task, index) {
  const {
    channel, goal, solve, priority = 0, start = -Infinity, end = Infinity,
    fadeIn = .35, fadeOut = .45, weight = 1, contact = false, mode = 'replace',
  } = task;
  const hand = sides.some(side => handName(side) === channel);
  if (!channels.includes(channel) || goal == null && typeof solve !== 'function') throw new TypeError('Expected a composer channel and goal');
  if (solve && (!hand || goal != null || contact)) throw new TypeError('Only a hand task brings its own solver, in place of a goal');
  finite(priority, 'priority');
  if (!(start < end) || start !== -Infinity && !Number.isFinite(start) || end !== Infinity && !Number.isFinite(end))
    throw new RangeError('Expected increasing task times');
  if (!(fadeIn > 0) || !(fadeOut > 0) || !Number.isFinite(fadeIn + fadeOut) || !Number.isFinite(weight) || !(weight >= 0 && weight <= 1))
    throw new RangeError('Expected positive fades and a weight from zero to one');
  if (!['replace', 'add'].includes(mode) || mode === 'add' && !['torso', 'head', 'lowerBody'].includes(channel))
    throw new RangeError('Invalid blend mode for ' + channel);
  if (contact && (!sides.some(side => handName(side) === channel) || weight !== 1 ||
    end - (end === Infinity ? 0 : fadeOut) <= start + (start === -Infinity ? 0 : fadeIn)))
    throw new RangeError('A grip contact needs a full-weight hand task with a hold interval');
  return { channel, goal, solve, priority, start, end, fadeIn, fadeOut, weight, contact, mode, index };
}

const strength = (task, t) => task.weight * ease((t - task.start) / task.fadeIn) * ease((task.end - t) / task.fadeOut);

function angles(tasks, frame, base) {
  for (const { goal, weight, mode } of tasks) {
    const wish = sample(goal, frame);
    if (!wish) continue;
    for (const key of Object.keys(base)) {
      if (wish[key] === undefined) continue;
      const value = finite(wish[key], key);
      base[key] = mode === 'add' ? base[key] + value * weight : mix(base[key], value, weight);
    }
  }
  return base;
}

function gazeOf(tasks, frame) {
  let target, weight = 0, headWeight = 0;
  for (const task of tasks) {
    const wish = sample(task.goal, frame);
    if (!wish) continue;
    const point = vector(wish.target);
    if (!Number.isFinite(point.lengthSq())) throw new TypeError('Expected a finite gaze target');
    const share = task.weight * clamp(finite(wish.weight ?? 1, 'gaze weight'));
    if (!share) continue;
    const next = mix(weight, 1, share);
    target = target ? target.lerp(point, share / next) : point;
    const follow = clamp(finite(wish.headWeight ?? .65, 'head weight'));
    headWeight = mix(headWeight, follow, share);
    weight = next;
  }
  return weight ? { target, weight, headWeight } : null;
}

// The swinging elbow can cross the new shoulder-to-wrist line. Carry the
// arm's bend plane to the reach before its projection vanishes and flips.
function elbowGuide(arm, position) {
  const shoulder = at(arm.upper), elbow = at(arm.lower), upper = elbow.clone().sub(shoulder);
  const reach = position.clone().sub(shoulder).normalize(), length = upper.length();
  // In the calibrated arm frame X runs down the arm and Y is its hinge.
  const frame = turn(arm.upper).multiply(arm.upperOffset.clone().invert());
  const pole = new Vector3(0, 0, 1).applyQuaternion(frame);
  pole.applyQuaternion(new Quaternion().setFromUnitVectors(upper.normalize(), reach));
  // Keep the original guide while the elbow projects at least 35% of the
  // upper arm's length onto the bending side of the reach.
  const blend = ease(1 - upper.dot(pole) / .35);
  return elbow.lerp(shoulder.addScaledVector(pole, length), blend);
}

function handOf(tasks, frame, side, arm) {
  const wrist = at(arm.hand), elbow = at(arm.lower), orientation = turn(arm.hand);
  let weight = 0, contact = false, attachment;
  const shapes = [];
  for (const task of tasks) {
    const goal = sample(task.goal, frame);
    if (!goal) {
      if (task.contact && task.weight === 1) throw new TypeError('A held contact requires a hand target');
      continue;
    }
    const wish = goal.grip ? { ...goal, ...gripTarget(goal.grip, goal.transform) } : goal;
    const request = armChain.request(arm, wish);
    const share = task.weight * (task.contact ? 1 : clamp(finite(request.weight, 'hand weight')));
    if (!share) continue;
    wrist.lerp(request.position, share);
    if (request.desired) orientation.slerp(request.desired, share);
    elbow.lerp(request.elbowPole ?? elbowGuide(arm, request.position), share);
    if (wish.grasp) shapes.push({ grasp: wish.grasp, share });
    if (task.contact && task.weight === 1) {
      contact = true;
      if (goal.transform && request.desired) {
        attachment = { transform: goal.transform, wrist: request.position, orientation: request.desired };
      }
    }
    weight = mix(weight, 1, share);
  }
  if (!weight) return;
  return { target: { position: wrist, quaternion: orientation, elbowPole: elbow, elbowFixed: true },
    weight, shapes, contact, attachment, side };
}

function handBones(skeleton, side) {
  const suffix = '_' + side[0];
  const digit = /^(thumb|index|middle|ring|pinky)_/;
  return skeleton.bones.filter(b => b.name.endsWith(suffix))
    .filter(b => /^(clavicle|scapula|upperarm|lowerarm|hand)_/.test(b.name) || digit.test(b.name))
    .map(bone => ({ bone, digit: digit.test(bone.name) }));
}

function solveHands(skeleton, active, groups) {
  const before = active.map(({ side }) => groups[side].map(({ bone }) => bone.quaternion.clone()));
  const fixed = { spine: false };
  const solved = active.length === 2 ? solveTwoHandTargets(skeleton, active[0].target, active[1].target, fixed)
    : { [active[0].side]: solveHandChain(skeleton, active[0].side, active[0].target, fixed) };
  for (const [i, job] of active.entries()) {
    const { side, weight, shapes, contact, attachment, target } = job, result = solved[side];
    const settle = ease(weight / .4);
    groups[side].forEach(({ bone, digit }, j) => {
      if (!digit && settle < 1) bone.quaternion.copy(before[i][j].slerp(bone.quaternion, settle));
    });
    const digits = groups[side].filter(part => part.digit);
    for (const { grasp, share } of shapes) {
      const previous = digits.map(({ bone }) => bone.quaternion.clone());
      solveFingerGrasp(skeleton, side, grasp);
      if (share < 1) digits.forEach(({ bone }, j) => bone.quaternion.copy(previous[j].slerp(bone.quaternion, share)));
    }
    const bone = skeleton.getBoneByName('hand_' + side[0]), position = at(bone), quaternion = turn(bone);
    const positionError = position.distanceTo(target.position), orientationError = quaternion.angleTo(target.quaternion);
    const transform = attachment && heldTransform(attachment, position, quaternion);
    solved[side] = { ...result, contact, weight, position, quaternion, positionError, orientationError, ...transform && { transform },
      reached: positionError <= .001 && orientationError < 1e-5 };
  }
  return solved;
}

// Bring the clock to rest at a plan boundary with zero acceleration. Match
// ordinary playback speed at the inner end of the ramp.
function easeClock(time, duration) {
  const edge = Math.min(.25, duration / 2);
  const ramp = u => u ** 3 * (6 + u * (-8 + 3 * u));
  if (edge && time < edge) return edge * ramp(clamp(time / edge));
  if (edge && time > duration - edge) return duration - edge * ramp(clamp((duration - time) / edge));
  return time;
}

function groundedPlan(plan) {
  if (plan?.kind === 'float') throw new RangeError('Motion composition needs a grounded footstep plan');
  return plan;
}

function sharedFeet(a, b) {
  return sides.every(side => {
    const p = a.feet[side], q = b.feet[side];
    return p.planted && q.planted && p.ankle.distanceTo(q.ankle) < 1e-5 &&
      Math.abs(Math.sin((p.yaw - q.yaw) / 2)) < 1e-5 &&
      Math.abs(p.pitch - q.pitch) < 1e-5 && Math.abs(p.toeBend - q.toeBend) < 1e-5 &&
      (p.lay ?? new Quaternion()).angleTo(q.lay ?? new Quaternion()) < 1e-5;
  });
}

function walkSequence(human, walks) {
  const { skeleton } = human, { bones } = skeleton, seam = .28;
  walks = walks.map(entry => entry?.plan ? { rest: 0, ...entry } : { plan: entry, rest: 0 });
  if (!walks.length || walks.some(({ plan, rest }) => !(plan?.duration >= 0) || !Number.isFinite(plan.duration) || !(rest >= 0) || !Number.isFinite(rest)))
    throw new TypeError('Expected a nonempty array of footstep plans');
  const sections = [];
  let start = 0;
  for (const { plan, rest } of walks) {
    groundedPlan(plan);
    const end = start + plan.duration + rest;
    sections.push({ plan, start, end });
    start = end + seam;
  }
  return (time, entry) => {
    const i = Math.max(0, sections.findLastIndex(section => section.start <= time));
    const { plan, start, end } = sections[i], next = sections[i + 1];
    if (!next || time <= end) return poseWalk(skeleton, plan, easeClock(time - start, plan.duration));
    const from = poseWalk(skeleton, plan, plan.duration);
    const rotations = bones.map(bone => bone.quaternion.clone());
    const rig = rigFor(skeleton), pelvis = rig.pelvis.b, oldPosition = pelvis.position.clone();
    human.setPose(entry);
    const to = poseWalk(skeleton, next.plan, 0);
    if (!sharedFeet(from, to)) throw new RangeError('Adjacent footstep plans need the same grounded seam stance');
    const share = ease((time - end) / seam);
    pelvis.position.lerp(oldPosition, 1 - share);
    bones.forEach((bone, j) => bone.quaternion.copy(rotations[j].slerp(bone.quaternion, share)));
    from.pelvis.copy(at(pelvis));
    from.yaw += share * Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw));
    for (const side of sides) {
      const leg = rig[side], foot = from.feet[side];
      foot.hip.copy(at(leg.hip.b));
      poseLeg(leg, foot, from.yaw);
    }
    return from;
  };
}

/**
 * Compose task goals on a figure. The base is evaluated afresh at every time.
 * Callbacks sample goals from seconds and the current frame in world space.
 * `body(seconds, entry)` poses the whole figure in place of `locomotion` and
 * returns at least its facing as `yaw`. A hand task may have `solve(frame,
 * { side, weight })` in place of a goal, for a solver that poses the arm itself.
 */
export function createMotionComposer(human, { locomotion, body, base, tasks = [], corridor } = {}) {
  const { skeleton } = human;
  if (body && (locomotion || typeof body !== 'function')) throw new TypeError('Expected a body function in place of locomotion');
  const sequence = body ?? (Array.isArray(locomotion) ? walkSequence(human, locomotion) : null);
  if (!sequence) groundedPlan(locomotion?.plan ?? locomotion);
  const ordered = tasks.map(readTask).sort(byPriority);
  const plans = Object.fromEntries(channels.map(channel => [channel, ordered.filter(task => task.channel === channel)]));
  // Follow the arms on both sides of a fade so the shoulder cap doesn't
  // jump when the first hand task starts or the last one releases.
  const cloth = plans.leftHand.length || plans.rightHand.length ? motionStates.get(human) : null;
  const groups = Object.fromEntries(sides.map(side => [side, handBones(skeleton, side)]));
  for (const side of sides) {
    const set = plans[handName(side)];
    const holds = set.filter(task => task.contact).sort((a, b) => a.start - b.start);
    if (holds.some((task, i) => i && task.start < holds[i - 1].end)) throw new RangeError('Overlapping grip contacts on ' + side);
    plans[handName(side)] = [...set.filter(task => !task.contact), ...holds];
  }

  // `bones: true` is for whoever plans on the joints alone: the clothes stay behind.
  function pose(seconds, { bones = false } = {}) {
    const time = finite(seconds, 'time');
    const entry = sample(base, { time, human }) ?? {};
    // The legs of a walk come after this. A bag at the hip waits for them, unless a hand needs it.
    const worn = wornLevels.get(skeleton), waits = !!(worn && locomotion && !cloth) && human.level?.parts?.motion !== 'joints';
    if (waits) worn.waits = true;
    try { human.setPose(entry); } finally { if (waits) worn.waits = false; }
    const walk = !sequence && sample(locomotion, { time, human });
    const walking = sequence ? sequence(time, entry) : walk && poseWalk(skeleton, groundedPlan(walk.plan ?? walk), walk.time ?? time);
    const pelvis = skeleton.getBoneByName('pelvis'), origin = at(pelvis);
    const frame = {
      time, human, walking,
      point: offset => routeFrame(origin, walking?.yaw ?? 0, vector(offset)),
    };
    const active = name => plans[name].flatMap(task => {
      const weight = strength(task, time);
      return weight > 0 ? [{ ...task, weight }] : [];
    });
    const passage = sample(corridor, frame);
    const lower = angles(active('lowerBody'), frame, { lateral: .65 * (passage?.pelvisShift ?? 0) });
    // A body without walking feet, such as somebody on a seat, keeps its hips.
    const pelvisShift = shiftPelvis(skeleton, walking?.feet?.left?.hip ? walking : null, lower.lateral);
    if (pelvisShift) origin.copy(at(pelvis));
    const torso = angles(active('torso'), frame, { yaw: passage?.torsoYaw ?? 0, pitch: 0, roll: .8 * pelvisShift });
    applyTorso(skeleton, torso);
    const head = angles(active('head'), frame, { yaw: passage?.gazeYaw ?? 0, pitch: passage?.nodPitch ?? 0 });
    const gaze = gazeOf(active('gaze'), frame);
    if (gaze) aimHead(skeleton, gaze.target, gaze.headWeight);
    applyHead(skeleton, head);

    // A solver that poses its own arm goes before the goals: it may move the
    // shoulders, and the other hand is then solved on where they are.
    const solved = {};
    for (const side of sides) for (const task of active(handName(side))) if (task.solve) solved[side] = task.solve(frame, { side, weight: task.weight });
    const jobs = sides.flatMap(side => {
      // The free-arm tuck is the underlying pose during an approach or release.
      applyTuck(skeleton, side, passage?.armTuck[side] ?? 0);
      const claims = active(handName(side)).filter(task => !task.solve);
      if (!claims.length) return [];
      const hand = handOf(claims, frame, side, armChain.rig(skeleton)[side[0]]);
      return hand ? [hand] : [];
    });
    const hands = jobs.length ? solveHands(skeleton, jobs, groups) : {};
    human.updateOptics?.(gaze ? { ...entry, gaze: { target: gaze.target.toArray(), weight: gaze.weight, headWeight: 0 } } : entry);
    human.root.updateMatrixWorld(true);
    if (cloth && !bones && human.level?.parts?.motion === 'settled') cloth.follow(cloth.level());
    if (walking || waits) worn?.afterWalk?.(walking?.striding);
    return { ...frame, hands, solved, torso, head, gaze, pelvisShift, corridor: passage };
  }

  return { pose };
}
