import { MathUtils, Quaternion, Vector3 } from 'three';

import { readAid } from '../shared/aids.mjs';
import { isAdult } from '../shared/grown.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { turnFolds } from '../shared/hinge-fold.mjs';
import { armChain, solveHandChain } from './hand-ik.mjs';
import { contactSkin, devicePoints, meshPoints, support, transformPoints } from './kiosk-contact.mjs';
import { buttonFingers, kioskGrip } from './kiosk-grip.mjs';
import { handFrame } from './object-grasp.mjs';
import { fitRider } from './ride.mjs';

const { clamp, degToRad, lerp, smootherstep } = MathUtils;
const v = (x, y, z) => new Vector3(x, y, z);
const Y = v(0, 1, 0), Z = v(0, 0, 1), X = v(1, 0, 0), ZERO = v(0, 0, 0);
const ramp = (t, from, to) => smootherstep(t, from, to);
const turn = (axis, degrees) => new Quaternion().setFromAxisAngle(axis, degToRad(degrees));
const at = bone => bone.getWorldPosition(v());
const rotation = bone => bone.getWorldQuaternion(new Quaternion());
const SKIN_GAP = .00008;
const CONTACT_TOLERANCE = .00030;
const BUTTON_CONTACT_GAP = .0005;
const MODES = ['button', 'card', 'phone', 'watch'];
const REACH_END = .40, WITHDRAW = .62;

function number(value, name) {
  if (!Number.isFinite(value)) throw TypeError('Expected finite kiosk ' + name);
  return value;
}

function vector(values, name) {
  const out = values?.isVector3 ? values.clone() : Array.isArray(values) && values.length === 3 ? v(...values) : null;
  if (!out || !Number.isFinite(out.lengthSq())) throw TypeError('Expected finite kiosk ' + name + ' vector');
  return out;
}

function wristRotation(model, { fingerDir, palmNormal }) {
  const along = vector(fingerDir, 'fingerDir').normalize(), palm = vector(palmNormal, 'palmNormal').projectOnPlane(along).normalize();
  if (along.lengthSq() < .9 || palm.lengthSq() < .9) throw RangeError('Kiosk wrist directions must span a plane');
  return handFrame(model, along, palm);
}

function wristCandidates(mode, model, grip, override) {
  if (override?.isQuaternion) {
    if (!Number.isFinite(override.lengthSq()) || !override.lengthSq()) throw RangeError('Invalid kiosk wrist quaternion');
    return [override.clone().normalize()];
  }
  if (override != null) return [wristRotation(model, override)];
  const side = model.sign;
  if (mode === 'button') {
    return [.35, .57, .15, .76, -.05].flatMap(y => [0, -.38, .36].map(palmY =>
      wristRotation(model, { fingerDir: [-side * .10, y, 1], palmNormal: [-side, palmY, .1] })));
  }
  if (mode === 'watch') {
    return [-.75, -.56, -.92].flatMap(x => [.64, .36, .82].flatMap(y =>
      [.05, -.18, .24].map(z => wristRotation(model, { fingerDir: [x * side, y, z], palmNormal: [0, .1, -1] }))));
  }
  const inverse = grip.quaternion.clone().invert();
  if (mode === 'phone') {
    return [30, 45, 55, 18, 65].flatMap(pitch => [12, 0, 28, -21, 51].map(roll =>
      turn(Y, 180).multiply(turn(X, -pitch)).multiply(turn(Z, side * roll)).multiply(inverse)));
  }
  return [32, 46, 58, 21, 67, 8].flatMap(pitch => [18, 43, -15, 73, -45].flatMap(roll =>
    [0, 180].map(flip => turn(X, pitch).multiply(turn(Z, side * roll)).multiply(turn(Y, flip)).multiply(inverse))));
}

function turnTarget(target, quaternion, elbowPole) {
  return { position: target, quaternion, elbowPole, shoulder: { lift: 0, protract: 0 } };
}

/**
 * Reach a vertical reader (+Z in a person's frame). Lengths are metres, times
 * are seconds, yaw is radians. +X is the person's left. A device is worn or
 * held in the hand throughout. Each sample starts from an absolute body pose.
 */
export function createKioskReach(human, options = {}) {
  const { props, hand = 'right', yaw = 0, origin = [0, 0, 0], duration = 2.45, wrist, gaze = 1 } = options;
  if (!props?.kiosk?.root?.isObject3D) throw TypeError('Expected kiosk props from createKioskProps');
  if (props.disposed) throw Error('Kiosk props have been disposed');
  if (!isAdult(human) || typeof human.setPose !== 'function')
    throw TypeError('Kiosk reach requires an assembled adult');
  if (human.disposed) throw Error('The adult figure has been disposed');
  const { mode, stance, kiosk, chair } = props;
  if (!MODES.includes(mode)) throw RangeError('Unknown kiosk action ' + mode);
  if (!['standing', 'wheelchair'].includes(stance)) throw RangeError('Expected standing or wheelchair');
  if (!['left', 'right'].includes(hand)) throw RangeError('Expected left or right hand');
  if (!(number(duration, 'duration') > 0) || number(gaze, 'gaze') < 0 || gaze > 1)
    throw RangeError('Expected positive duration and gaze in [0, 1]');

  const { root, bones, skeleton } = human, side = hand[0], model = handModel(skeleton, side), handBone = model.hand;
  const girdle = armChain.rig(skeleton).girdle;
  const seated = stance === 'wheelchair', button = mode === 'button', base = vector(origin, 'origin');
  const facing = new Quaternion().setFromAxisAngle(Y, number(yaw, 'yaw'));
  const toward = Z.clone().applyQuaternion(facing), across = X.clone().applyQuaternion(facing);
  const world = point => point.applyQuaternion(facing).add(base);
  const chairSpec = seated ? readAid('wheelchair') : null;
  const fit = seated ? fitRider(human, chairSpec, { back: 5, slouch: .25, hands: { left: 'lap', right: 'lap' } }) : null;
  const joints = { ...fit?.pose.joints };
  if (seated) for (const suffix of ['l', 'r']) {
    delete joints['shoulder_' + suffix];
    delete joints['elbow_' + suffix];
  }
  if (!seated && !button) {
    joints['shoulder_' + side] = { raise: 5, abduct: 6 };
    joints['elbow_' + side] = { flex: 46 };
  }
  const offset = world(v(fit?.pose.root.x ?? 0, 0, fit?.pose.root.z ?? 0));
  const stancePose = {
    ...fit?.pose, joints,
    surfaceY: base.y + (fit?.pose.surfaceY ?? 0),
    root: { x: offset.x, z: offset.z, yaw },
  };
  human.setPose(stancePose);
  const shoulder = bones['upperarm_' + side], forearm = bones['lowerarm_' + side];
  const distance = mode === 'watch' ? (seated ? .465 : .42) : mode === 'phone' ? (seated ? .60 : .48) : seated ? .65 : .55;
  const height = number(options.height ?? at(shoulder).y - base.y - (mode === 'watch' ? .19 : .115), 'height');
  const lateral = number(options.lateral ?? model.sign * (mode === 'watch' ? .13 : .21), 'lateral');
  const forward = number(options.forward ?? distance, 'forward');
  const clearance = number(options.clearance ?? (button ? SKIN_GAP : .001), 'clearance');
  const handClearance = number(options.handClearance ?? (button ? 0 : .001), 'handClearance');
  if (height <= 0 || forward <= 0 || clearance < 0 || handClearance < 0)
    throw RangeError('Expected positive reader height and forward offset, and nonnegative clearances');

  const reader = world(v(lateral, height, forward)), faceNormal = toward.clone().negate();
  const skin = contactSkin(human, side), restDigits = model.measure();
  const scale = handBone.getWorldScale(v()).x;
  const grip = button ? null : kioskGrip(props, model, scale, skin.hand(), restDigits);
  const fingers = button ? buttonFingers(model, restDigits) : grip.values;

  kiosk.setHeight(height);
  kiosk.root.position.copy(reader);
  kiosk.root.quaternion.copy(facing);
  if (chair) {
    chair.position.copy(base);
    chair.quaternion.copy(facing);
  }
  const device = grip?.root ?? null, geometry = grip ? meshPoints(device) : null;
  if (grip) {
    handBone.add(device);
    device.position.copy(grip.position);
    device.quaternion.copy(grip.quaternion);
    device.scale.setScalar(1 / scale);
  }

  const look = reader.clone();
  const restingWrist = at(handBone), restingTurn = rotation(handBone), restingElbow = at(forearm);
  if (seated && grip) restingWrist.y += .035;
  const reachLean = 3 + clamp((forward - .43) * 32, 0, seated ? 10 : 6);
  const arch = .035 * scale;
  function pose(bend, eyes, lean = reachLean) {
    human.setPose({ ...stancePose, joints: {
      ...joints,
      spine: { ...joints.spine, lean: (joints.spine?.lean ?? 0) + bend * lean, twist: -model.sign * (seated ? 6 : 8) * bend,
        side: -4 * bend * clamp(lateral, -.4, .4) },
    }, gaze: { target: look.toArray(), weight: eyes * gaze, headWeight: eyes * gaze, headShare: .69 } });
  }
  function place(target, quaternion, elbowPole, values) {
    const arm = solveHandChain(skeleton, hand, turnTarget(target, quaternion, elbowPole), { spine: false });
    model.apply(values);
    turnFolds(skeleton, forearm);
    girdle.drive(side);
    root.updateMatrixWorld(true);
    return arm;
  }
  function surface() {
    return device ? devicePoints(device, geometry) : skin.tip();
  }
  function clearances(target) {
    const handPoints = skin.hand(), own = support(surface(), toward, target);
    return { own, farthest: support(handPoints, toward, target) };
  }

  // The reader is fixed. Fit the wrist back from the actual supporting part,
  // then choose a comfortable feasible presentation before starting the clip.
  // This keeps the arm from choosing a different wrist roll in later samples.
  pose(1, 1);
  model.apply(fingers);
  root.updateMatrixWorld(true);
  const initialTurn = rotation(handBone), initialWrist = at(handBone);
  const localTip = button ? transformPoints(skin.tip(), initialTurn.clone().invert(),
    initialWrist.clone().negate().applyQuaternion(initialTurn.clone().invert())) : null;
  const localGeometry = device ? transformPoints(geometry, grip.quaternion, grip.position.clone().multiplyScalar(scale)) : localTip;
  const endpoint = reader.clone().addScaledVector(faceNormal, clearance);
  const candidates = wristCandidates(mode, model, grip, wrist);
  // Every presentation, the most comfortable first.
  function fitWrist(lean) {
    const fits = [];
    for (const candidate of candidates) {
      const quaternion = candidate.clone().premultiply(facing);
      const cloud = transformPoints(localGeometry, quaternion, ZERO);
      const point = support(cloud, toward, ZERO).point;
      const goal = endpoint.clone().sub(point);
      let arm = place(goal, quaternion, undefined, fingers);
      let { own, farthest } = clearances(endpoint);
      goal.add(endpoint.clone().sub(own.point));
      arm = place(goal, quaternion, arm.elbow, fingers);
      ({ own, farthest } = clearances(endpoint));
      const miss = Math.abs(own.depth - endpoint.dot(toward));
      const inFront = Math.max(0, farthest.depth - own.depth + (button ? 0 : handClearance - clearance));
      const aim = own.point.clone().sub(endpoint).projectOnPlane(toward).length();
      const cost = 100 * miss + 220 * inFront + 40 * Math.max(0, aim - kiosk.radius * .7)
        + 4 * arm.positionError + 2 * arm.orientationError
        + .055 * Math.abs(arm.wristFlex) + .11 * Math.abs(arm.wristDeviation)
        + .035 * Math.abs(arm.pronation) + .025 * quaternion.angleTo(restingTurn);
      fits.push({ lean, goal, quaternion, elbow: arm.elbow, cost });
    }
    return fits.sort((a, b) => a.cost - b.cost);
  }

  let disposed = false;
  function solve(seconds, best) {
    if (disposed || props.disposed) throw Error('Kiosk reach has been disposed');
    if (human.disposed) throw Error('The adult figure has been disposed');
    const time = clamp(number(seconds, 'sample time'), 0, duration), t = time / duration;
    const reach = ramp(t, .075, REACH_END) * (1 - ramp(t, WITHDRAW, .94));
    const contactPhase = t >= REACH_END && t <= WITHDRAW;
    const motion = button && contactPhase ? ramp(t, REACH_END, .455) * (1 - ramp(t, .56, WITHDRAW)) : 0;
    const eyes = .23 + .77 * ramp(t, 0, .23) * (1 - ramp(t, .72, 1));
    pose(reach, eyes, best.lean);
    const values = button ? restDigits.map((angle, i) => lerp(angle, fingers[i], reach)) : fingers;
    const quaternion = restingTurn.clone().slerp(best.quaternion, reach);
    const elbowPole = restingElbow.clone().lerp(best.elbow, reach);
    const target = restingWrist.clone().lerp(best.goal, reach);
    target.y += arch * Math.sin(Math.PI * reach);
    target.addScaledVector(across, model.sign * .025 * Math.sin(Math.PI * reach));

    function attempt(travel) {
      const travelDepth = kiosk.stroke * (1 - travel);
      const plane = reader.clone().addScaledVector(faceNormal, travelDepth);
      const desired = plane.clone().addScaledVector(faceNormal, clearance);
      const wall = reader.clone().addScaledVector(toward, .013).dot(toward);
      const command = target.clone().addScaledVector(faceNormal, reach * travelDepth);
      const axial = desired.dot(toward);
      const handLimit = button ? Math.min(wall, plane.dot(toward) + .001) : plane.dot(toward) - handClearance;
      const read = (position, orientation, elbow, digits) => {
        const arm = place(position, orientation, elbow, digits);
        return { arm, ...clearances(desired) };
      };
      let measured;
      for (let i = 0; i < 5; i++) {
        measured = read(command, quaternion, elbowPole, values);
        const { arm, own, farthest } = measured;
        // Keep the entire device in front of the reader and the wrist and
        // fingers clear. On approach correct only toward the person.
        const blocked = Math.max(0, farthest.depth - handLimit);
        const error = contactPhase ? axial - own.depth : Math.min(0, axial - own.depth);
        const correction = blocked ? Math.min(error, -blocked) : error;
        if (Math.abs(correction) < SKIN_GAP || arm.positionError > .002 && correction > 0) break;
        if (i < 4) command.addScaledVector(toward, correction - SKIN_GAP / 2);
      }
      // At a wrist limit, backing the joint straight out can make a finger
      // swing into the plate. Withdraw the presentation along with the arm.
      for (const share of [.84, .64, .42, .20, 0]) {
        if (measured.farthest.depth <= handLimit + SKIN_GAP && measured.own.depth <= axial + SKIN_GAP) break;
        measured = read(restingWrist.clone().lerp(command, share), restingTurn.clone().slerp(quaternion, share),
          restingElbow.clone().lerp(elbowPole, share), button ? restDigits.map((angle, i) => lerp(angle, values[i], share)) : values);
      }
      const { arm, own, farthest } = measured;
      const gap = plane.dot(toward) - own.depth;
      const handGap = plane.dot(toward) - farthest.depth;
      const radial = own.point.clone().sub(plane).projectOnPlane(toward);
      const onFace = button ? radial.length() <= kiosk.radius : Math.abs(radial.dot(across)) <= kiosk.radius && Math.abs(radial.y) <= kiosk.radius;
      const reached = onFace && gap >= -SKIN_GAP && Math.abs(gap - clearance) <= CONTACT_TOLERANCE
        && (!button || gap <= BUTTON_CONTACT_GAP) && handGap >= (button ? -.001 : handClearance) - SKIN_GAP;
      return { arm, point: own.point, plane, gap, handGap, reached };
    }

    let result = attempt(motion);
    // A stroke is driven by the finger. If the moving face could not be
    // reached, return to its up position and measure that actual surface.
    const travel = motion && result.reached ? motion : 0;
    if (motion && !travel) result = attempt(0);
    const contact = contactPhase && result.reached;
    const unreachable = contactPhase && (!contact || motion > 0 && !travel);
    const active = contact && (!button || travel >= .999);
    return { ...result, time, contact, active, travel, normal: faceNormal.clone(),
      phase: contactPhase ? unreachable ? 'unreachable' : 'contact' : t < REACH_END ? 'approach' : 'withdraw',
      unreachable };
  }

  // A watch sits behind the fingertips. A shorter seated adult may need to
  // bring the shoulder forward before the wrist can turn without the fingers
  // striking the reader. Fit the smallest additional hinge once, then use
  // the same posture throughout the reach, including out-of-order samples.
  // Whoever still falls short turns the wrist another way.
  const reaches = fit => solve(duration / 2, fit).contact, fits = fitWrist(reachLean);
  let presentation = fits[0];
  if (!reaches(presentation)) {
    let other;
    for (let lean = reachLean + 4; seated && mode === 'watch' && !other && lean <= 20; lean += 4) {
      pose(1, 1, lean);
      other = fitWrist(lean).slice(0, 1).find(reaches);
    }
    presentation = other ?? fits.slice(1, 12).find(reaches) ?? presentation;
  }

  function sample(seconds) {
    const frame = solve(seconds, presentation);
    kiosk.update(frame.travel, frame.active);
    return frame;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    props.dispose();
  }

  return { sample, duration, dispose, kiosk: kiosk.root, chair, device, props: [kiosk.root, ...(chair ? [chair] : [])] };
}
