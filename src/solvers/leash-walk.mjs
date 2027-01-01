// Somebody walks a dog that lunges now and then. The legs answer the pull of the
// lead in newtons as they answer a shove (recovery-plan.mjs). On top of that the
// arm is yanked straight, the shoulder goes with it, the eyes find the dog, and
// then the person leans back and holds. Method and sources: docs/activities.md.
import { Quaternion, Vector3 } from 'three';
import { isAdult } from '../shared/grown.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { dimensions, fitHand, hold } from './activity-pose.mjs';
import { createMotionComposer } from './composer.mjs';
import { clamp, other, sign } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps } from './footstep-pose.mjs';
import { drape } from './lead-line.mjs';
import { face, rotation, sides, X, Y, Z } from './locomotion-rig.mjs';
import { ease } from './motion-regions.mjs';
import { evaluateBalanceRecovery, planBalanceRecovery } from './recovery.mjs';

// The median of the hardest pull of a walk, and a time that gives the hardest one
// of all, 412.5 N, its rise of 2870 N/s (Peebles and others 2026).
const PEAK = 125, SECONDS = .45, MOST = 450;
// Height of the collar and length of the loop from the hand to its end.
const COLLAR = .45, LOOP = .105;
// Seconds from the pull until the eyes set out, and until the muscles of arm and
// trunk hold against it. How long both last after it.
const SEES = .13, HOLDS = .3, STAYS = .35, EASES = .9;
// How far a wrist bends at most to face the lead, in radians: while it hangs, and in a pull.
const LOOSE = .16, FIRM = .3;
// Trunk that goes with the pull and then against it, in radians: ahead, turned with
// the arm, and to the side.
const YANK = { pitch: .1, yaw: .42 }, BRACE = { pitch: -.25, yaw: -.16, roll: .07 };

function readPull({ at, force = { x: 0, z: PEAK }, seconds = SECONDS, ...rest }, i) {
  if (Object.keys(rest).length) throw TypeError(`Unknown pulls[${i}].${Object.keys(rest)[0]}. Expected at, force or seconds`);
  expectOptions(force, ['x', 'z'], 'part of a force');
  const { x = 0, z = 0 } = force, newtons = Math.hypot(x, z);
  expectNumbers({ at, x, z, seconds }, `pulls[${i}]`);
  if (!(at >= 0 && newtons > 0 && newtons <= MOST && seconds >= .1 && seconds <= 1)) throw RangeError(`Expected pulls[${i}] within the walk, of up to ${MOST} N and 0.1 to 1 seconds`);
  return { at, end: at + seconds, seconds, newtons, force: { x, z }, dir: new Vector3(x / newtons, 0, z / newtons) };
}

/**
 * `pulls` lists { at, force, seconds }: the second of the walk, the hardest pull in
 * newtons to the left (x) and ahead (z) of the walker, and how long it lasts. The
 * other options are those of `planFootsteps`.
 */
export function createLeashWalk(human, { side = 'left', length = 1.28, gripRadius = .014, pulls, person, glances = true, ...route } = {}) {
  if (!isAdult(human) || typeof human.setPose !== 'function') throw TypeError('A leash walk requires an assembled adult');
  expectNumbers({ length, gripRadius }, 'leash walk');
  if (!sides.includes(side) || length < .6 || length > 5 || gripRadius < .008 || gripRadius > .025) throw RangeError('Invalid leash hand, length or grip radius');
  const { skeleton } = human, { startPos = { x: 0, z: 0 }, startYaw = 0, seed = 0 } = route;
  human.setPose({});
  // Strides differ more from one to the next with a dog (Peebles and others 2026).
  const walk = planFootsteps({ variability: 2, targetPos: { x: startPos.x - 5 * Math.sin(startYaw), z: startPos.z + 5 * Math.cos(startYaw) }, ...route, skeleton, armSwing: { [side]: false } });
  const tugs = (pulls ?? [{ at: .45 * walk.duration }]).map(readPull).sort((a, b) => a.at - b.at);
  if (tugs.some((tug, i) => i && tug.at < tugs[i - 1].end + .3)) throw RangeError('Leave 0.3 s between two pulls');
  const body = dimensions(skeleton), { rig, arm, span, length: L } = body, k = sign(side), fit = fitHand(rig, side, gripRadius);
  // A half sine is as strong on average as 2 / π of its peak.
  const steps = tugs.length ? planBalanceRecovery({ skeleton, route: walk, seed, ...person && { person },
    events: tugs.map(({ at, seconds, force }) => ({ type: 'push', at, seconds, height: 1.12 * L, force: { x: force.x * 2 / Math.PI, z: force.z * 2 / Math.PI } })) }) : null;
  // The way of the hand from the wrist to the knuckles, seen from the grip.
  const knuckles = handModel(skeleton, side).bind.middle_01.p.clone().applyQuaternion(fit.turn).normalize();
  const upper = rig[side].forearm.b.position.length() * rig.scale, fore = rig[side].hand.b.position.length() * rig.scale;
  const duration = steps?.duration ?? walk.duration;

  // How far a pull has the arm, and how far the person holds against it.
  const share = (tug, time) => {
    const taut = ease((time - tug.at + .22) / .24) * (1 - ease((time - tug.end - .2) / EASES));
    const hard = Math.tanh(tug.newtons / 110), back = ease((time - tug.at - HOLDS) / .34) * (1 - ease((time - tug.end - STAYS) / EASES)) * hard;
    return { taut, back, yank: ease((time - tug.at) / .19) * (1 - back / hard) * (1 - ease((time - tug.end) / .3)) * hard };
  };
  // The dog trots beside and ahead of the walker while the lead hangs.
  const roam = time => new Vector3(k * (.52 + .07 * Math.sin(2.2 * time)), 0, .92 + .12 * Math.sin(1.3 * time + 1));
  function now(time) {
    const all = { taut: 0, back: 0, yank: 0, dir: new Vector3(0, 0, 1e-6), force: 0 };
    for (const tug of tugs) {
      const own = share(tug, time);
      for (const key of ['taut', 'back', 'yank']) all[key] = Math.max(all[key], own[key]);
      all.dir.addScaledVector(tug.dir, own.taut);
      if (time > tug.at && time < tug.end) all.force = tug.newtons * Math.sin(Math.PI * (time - tug.at) / tug.seconds);
    }
    all.dir.normalize();
    return all;
  }

  // Turns a grip towards the forearm until the wrist bends no further than about `most`.
  // Where the hand goes, the elbow goes too, so this looks three times.
  function straighten(asked, joint, center, pole, most) {
    let turn = asked;
    for (let i = 0; i < 3; i++) {
      const wrist = fit.position.clone().applyQuaternion(turn).add(center).sub(joint), d = clamp(wrist.length(), .2 * arm, .999 * (upper + fore)), line = wrist.clone().normalize();
      const along = (d * d + upper * upper - fore * fore) / (2 * d), side = pole.clone().sub(joint).addScaledVector(line, -pole.clone().sub(joint).dot(line)).normalize();
      const elbow = line.clone().multiplyScalar(along).addScaledVector(side, Math.sqrt(Math.max(0, upper * upper - along * along)));
      const hand = knuckles.clone().applyQuaternion(asked), forearm = wrist.sub(elbow).normalize(), bend = hand.angleTo(forearm);
      const axis = hand.cross(forearm).normalize();
      turn = new Quaternion().setFromAxisAngle(axis, bend - most * Math.tanh(bend / most)).multiply(asked);
    }
    return turn;
  }

  const floorOf = ({ feet }) => Math.min(...sides.map(s => feet[s].ankle.y - rig[s].height));
  const middle = ({ feet, pelvis }) => pelvis.clone().setY(floorOf({ feet }));
  // Where the collar is as long as nobody knows where the hand will be.
  const near = ({ time, walking }) => {
    const { taut, dir } = now(time);
    return middle(walking).add(roam(time).lerp(dir.clone().multiplyScalar(length + .8 * arm).add(new Vector3(k * span, 0, 0)), taut).setY(COLLAR).applyQuaternion(face(walking.yaw)));
  };
  function lead({ time, walking }) {
    const facing = face(walking.yaw), { taut, back, yank, dir, force } = now(time), { feet } = walking;
    const own = v => v.applyQuaternion(facing), forward = own(Z.clone()), out = own(X.clone()).multiplyScalar(k), away = own(dir.clone());
    const stride = clamp(feet[other(side)].ankle.clone().sub(feet[side].ankle).dot(forward) / rig.legLength, -1, 1);
    const shoulder = body.shoulders().add(own(new Vector3(k * span, 0, 0)));
    // Where the shoulder is once the trunk has turned, which it has by now.
    const joint = rig[side].arm.b.getWorldPosition(new Vector3()).lerp(shoulder, .5), floor = floorOf(walking);
    const free = joint.clone().addScaledVector(out, .16 * arm).addScaledVector(Y, -.72 * arm).addScaledVector(forward, arm * (.45 + .16 * stride));
    const line = away.clone().multiplyScalar(Math.sqrt(length ** 2 - .4 ** 2)).setY(floor + COLLAR - joint.y + .25).normalize();
    const pulled = joint.clone().addScaledVector(line, 1.12 * arm);
    // Held close to the hip, with a bent elbow, and less far along a pull across the body.
    const close = joint.clone().addScaledVector(out, .1 * arm).addScaledVector(Y, -.62 * arm).addScaledVector(forward, .1 * arm).addScaledVector(away, .4 * arm).addScaledVector(out, .26 * arm * Math.max(0, -away.dot(out)));
    const hand = free.lerp(pulled, yank).lerp(close, back);
    const bearing = clamp(Math.atan2(away.dot(out), Math.max(.05, away.dot(forward))), -.75, .95) * Math.max(taut, .001);
    // A dog that pulls backwards has the fist point down and then after the lead.
    const behind = ease(-1.6 * dir.z), drop = .27 + .22 * yank + .1 * back + behind * (1.5 * yank + .9 * back);
    const asked = facing.clone().multiply(rotation(Y, k * bearing)).multiply(rotation(X, drop)).multiply(rotation(Z, -k * Math.PI / 2 * (1 - .35 * back)));
    const wrist = fit.position.clone().applyQuaternion(asked);
    hand.add(wrist).sub(joint).clampLength(0, .95 * arm).add(joint).sub(wrist);
    // The elbow points down and back. With the arm behind the body it points up
    // and out instead, or it would flip over as the arm swings past.
    const reach = hand.clone().sub(joint), pole = joint.clone().addScaledVector(out, .16 + .1 * back).addScaledVector(Y, -.4).addScaledVector(forward, -.16 - .2 * back);
    if (behind) pole.lerp(joint.clone().addScaledVector(reach, .5).addScaledVector(out, .16 + .1 * back).addScaledVector(Y, -.5 / arm * reach.dot(forward)).addScaledVector(forward, .5 / arm * reach.y), behind);
    const turn = straighten(asked, joint, hand, pole, LOOSE + (FIRM - LOOSE) * taut);
    const held = hold(rig, side, fit, hand, turn, pole, line.clone().multiplyScalar(force));
    // The loop turns about the grip to where the lead goes, and not back over the fist.
    const goes = line.clone().applyQuaternion(held.orientation.clone().invert());
    const gripTurn = held.orientation.clone().multiply(rotation(X, taut * Math.atan2(-goes.y, Math.hypot(goes.z, .35))));
    const start = Z.clone().applyQuaternion(gripTurn).multiplyScalar(LOOP).add(held.point);
    // At full stretch the collar is where the lead ends. Before and after, the dog is
    // on its own way, and never further than the lead allows.
    const rise = start.y - floor - COLLAR, level = Math.sqrt(Math.max(.01, length ** 2 - rise ** 2));
    const tight = start.clone().addScaledVector(away, level).setY(floor + COLLAR);
    const loose = middle(walking).add(own(roam(time))).setY(floor + COLLAR), across = loose.clone().sub(start).setY(0), slack = level - .12;
    const far = across.length();
    if (far > slack) loose.addScaledVector(across.normalize(), slack + .12 * Math.tanh((far - slack) / .12) - far);
    const anchor = loose.lerp(tight, taut);
    return { ...held, handle: held.point, gripTurn, anchor, tension: force, taut, ...drape(start, anchor, length, floor + .006) };
  }

  const tasks = [{ channel: side + 'Hand', solve: lead }];
  if (tugs.length) tasks.push({ channel: 'torso', goal: ({ time }) => {
    const { yank, back, dir } = now(time);
    return { pitch: YANK.pitch * yank * dir.z + BRACE.pitch * back * dir.z, yaw: k * (1 + 2 * Math.min(0, dir.z)) * (YANK.yaw * yank + BRACE.yaw * back), roll: (k * .5 * BRACE.roll + dir.x * BRACE.roll) * back };
  } });
  for (const { at, end } of tugs) tasks.push({ channel: 'gaze', priority: 1, start: at + SEES, end: end + STAYS + 1.1, fadeIn: .26, fadeOut: .55, goal: frame => ({ target: near(frame), headWeight: .8 }) });
  // In between, a look at the dog every few seconds.
  const key = keyOf(seed, 91);
  if (glances) for (let i = 0, t = 1 + 1.4 * draw(key, 0); t < duration - 1.2; t += 3.4 + 2.6 * draw(key, ++i)) {
    if (!tugs.some(({ at, end }) => t + 1.3 > at && t < end + 2)) tasks.push({ channel: 'gaze', start: t, end: t + 1.15, fadeIn: .3, fadeOut: .4, goal: frame => ({ target: near(frame), headWeight: .6 }) });
  }
  const composer = createMotionComposer(human, { tasks, body: time => steps ? evaluateBalanceRecovery(skeleton, steps, time) : evaluateLocomotionPose(skeleton, walk, time) });

  /** Pose the person at a second and give the lead: handle, gripTurn, line and anchor, the collar. */
  function sample(seconds) {
    if (human.disposed) throw Error('The adult figure has been disposed');
    if (!Number.isFinite(seconds)) throw TypeError('Expected finite leash walk time');
    const time = clamp(seconds, 0, duration), pose = composer.pose(time), { walking } = pose;
    return { ...pose.solved[side], time, alarm: walking.alarm ?? 0, feet: walking.feet, pelvis: walking.pelvis, yaw: walking.yaw, walking };
  }
  return { sample, duration, side, gripRadius, leashLength: length, walk, pulls: tugs.map(({ at, end, newtons, force }) => ({ at, end, newtons, force })) };
}
