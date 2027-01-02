import { EARTH_GRAVITY, resolveGravity } from './gravity.mjs';
import { Quaternion, Vector3 } from 'three';
import { DIGITS } from '../shared/hand-model.mjs';
import { isAdult } from '../shared/grown.mjs';
import { expectPoseNames, reflexOf } from '../shared/pose-names.mjs';
import { fitHandle, GripError, obstruction, withdrawal } from './object-grasp.mjs';
import { eating, mealBearings, mealRotation, meetBite, pinned } from './meal-motion.mjs';
import { evaluateLocomotionPose } from './footstep-pose.mjs';
import { lipReader, meetRim, sipping } from './rim.mjs';
import { ease, readObject, vec } from './object-motion.mjs';
import { fitWriting, restOnTable } from './writing.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { planArmMotion } from './arm-motion.mjs';
import { easyElbow } from './easy-arm.mjs';
import { sampleBreathing } from './breathing.mjs';
import { sampleEyeLife } from './portrait-attention.mjs';
import { clamp, DEG, finite, handSide, triple } from './vectors.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { checkObjectMotion } from './object-check.mjs';

const point = b => b.getWorldPosition(new Vector3());
const opposite = side => side === 'right' ? 'left' : 'right';
const rigid = (p, q) => ({ position: p.toArray(), rotation: q.toArray() });

// A wall fitting is placed by its pivot. For a vessel or a pen the
// physical bottom, not the handle centre, belongs on the work surface.
function place(human, side, { grips, baseY }) {
  const { bones } = human;
  const reach = point(bones.upperarm_r).distanceTo(point(bones.lowerarm_r)) + point(bones.hand_r).distanceTo(point(bones.lowerarm_r));
  const spine = point(bones.spine_03), sign = side === 'right' ? -1 : 1;
  const { part, style, pour } = grips[0];
  const at = (x, y, z) => new Vector3(spine.x + sign * x * reach, y, spine.z + z * reach);
  if (part.horizontal) {
    const paired = part === grips[1]?.part;
    const [x, , z] = part.center ?? [0, 0, 0];
    return at(paired ? 0 : .37, paired ? .90 - baseY : 1.05, paired ? .68 : .83).sub(new Vector3(x, 0, z));
  }
  if (style === 'press') return at(.27, 1.05, .94);
  if (style === 'lateral') return at(.22, 1, .80);
  if (style === 'tripod' || style === 'quadrupod') return at(.06, .90 - baseY, .78);
  return at(grips.length === 2 ? 0 : pour ? .30 : .21, .90 - baseY, .74);
}

function lowerBody(bend) {
  const hip = { raise: bend }, knee = { flex: 2 * bend }, ankle = { flex: -bend };
  return { hip_l: hip, hip_r: hip, knee_l: knee, knee_r: knee, ankle_l: ankle, ankle_r: ankle };
}

// Compare the height of the lower grip to the unloaded elbow. The wrist
// can take a small difference. Further down, bend at hips and knees with
// both feet on the floor. Keep the caller's seated and walking poses.
function stance(human, pose, start, grip, wall, held, sip) {
  const { upperarm_r, lowerarm_r } = human.bones;
  const shoulder = point(upperarm_r), elbow = shoulder.y - shoulder.distanceTo(point(lowerarm_r));
  const height = start.y + (grip.part.center?.[1] ?? 0) + (grip.offset ?? 0);
  const low = elbow - height;
  const { joints = {} } = pose;
  if (pose.seat || held || pose.base || joints.hip_l || joints.hip_r) return { pose, low, lean: 0 };
  // The grip on a drink must still work when it gets to the mouth.
  // Lower the elbow to meet it instead of pointing the fingers down.
  const lean = clamp(low * (sip ? 95 : 125) - (joints.spine?.lean ?? 0), 0, 32);
  const drop = clamp(low - (wall ? .15 : sip ? .032 : .16), 0, .185);
  if (!drop) return { pose, low, lean };
  const leg = point(human.bones.thigh_r).distanceTo(point(human.bones.foot_r));
  const bend = Math.acos(1 - drop / leg) / DEG;
  return { low, lean, bend, pose: { ...pose, surfaceY: pose.surfaceY ?? pose.root?.y ?? 0,
    joints: { ...lowerBody(bend), ...joints } } };
}

// For a raised vessel, leave the elbow forward and hanging below the
// shoulder. Express the pole relative to the actor, including during a walk.
function elbowHint(human, side, spec) {
  if (!spec.liftToFace && !spec.pour) return;
  const shoulder = point(human.bones['upperarm_' + side[0]]);
  const length = shoulder.distanceTo(point(human.bones['lowerarm_' + side[0]]));
  return shoulder.addScaledVector(new Vector3(side === 'right' ? -.26 : .26, -.95, .53), length);
}

function comfort(arm) {
  const upper = arm.elbow.clone().sub(arm.shoulder).normalize();
  // An elbow above the shoulder is expensive even if the wrist is straight.
  return 18 * Math.max(0, upper.y + .57) ** 2 + 1.8 * upper.x ** 2
    + .56 * arm.wristFlex ** 2 + 2.2 * arm.wristDeviation ** 2 + .26 * arm.pronation ** 2;
}

// Find room at the wrist and forearm by swivelling the elbow on the
// shoulder–wrist circle. Account for the combined 3D bend as well as roll.
function lidElbow(model, target, arm, easy) {
  const { shoulder, position } = arm;
  const axis = position.clone().sub(shoulder).normalize();
  if (!axis.lengthSq()) return easy;
  const along = model.palm.along.clone().applyQuaternion(target.quaternion);
  const palm = model.palm.normal.clone().applyQuaternion(target.quaternion);
  const initial = easy.elbow.clone().sub(shoulder);
  const elbow = new Vector3(), upper = new Vector3(), fore = new Vector3(), normal = new Vector3();
  const swing = new Quaternion();
  let best = Infinity, chosen = 0;
  for (const degrees of [0, -4, 4, -8, 8, -12, 12, -16, 16, -24, 24, -32, 32, -40, 40]) {
    elbow.copy(initial).applyAxisAngle(axis, degrees * DEG).add(shoulder);
    fore.copy(position).sub(elbow).normalize();
    upper.copy(elbow).sub(shoulder).normalize();
    const lift = Math.acos(clamp(-upper.y, -1, 1)) / DEG;
    const bend = along.angleTo(fore) / DEG;
    normal.copy(palm).applyQuaternion(swing.setFromUnitVectors(along, fore));
    const roll = 180 - normal.angleTo(upper.cross(fore).multiplyScalar(-model.sign)) / DEG;
    const cost = Math.max(0, bend - 34) ** 2 + Math.max(0, roll - 78) ** 2
      + 2 * Math.max(0, lift - 61) ** 2 + .02 * degrees ** 2;
    if (cost < best) {
      best = cost;
      chosen = degrees;
    }
    if (best === 0) break;
  }
  return { elbow: initial.applyAxisAngle(axis, chosen * DEG).add(shoulder), cost: easy.cost + .12 * best };
}

function reachLimit(arm, target) {
  const delta = target.position.clone().sub(arm.shoulder);
  if (delta.z < -.12) return 'The handle is behind the shoulder. Turn to face it.';
  if (arm.positionError > .001) {
    const length = arm.shoulder.distanceTo(arm.elbow) + arm.elbow.distanceTo(arm.position);
    if (delta.y < -.9 * length) return 'The handle is too low. Raise it or sit down.';
    if (delta.y > .9 * length) return 'The handle is too high. Lower it.';
    if (delta.length() >= .94 * length) return 'The handle is too far away. Stand closer.';
    return 'The arm has too little room to bend. Step back from the handle.';
  }
  if (Math.abs(arm.pronation) >= 99 * DEG) return 'The forearm is at its rotation limit. Turn the handle towards the palm.';
  return Math.abs(arm.wristDeviation) * 2 > Math.abs(arm.wristFlex)
    ? 'The wrist is at its sideways limit. Change the grip height or move the elbow closer.'
    : 'The wrist is at its flexion limit. Change the handle angle or stand closer.';
}

// Keep the successful grip on the other hand. For a low cylinder, try
// closing on a different diagonal before giving up on the placement.
function* purchases(human, side, handle, parts, motion) {
  const rail = handle.style === 'wrap' && handle.part.horizontal && !handle.part.yaw;
  const tips = handle.style === 'lateral' ? [15, 11, 18, 13, 16, 19, 27, 38, 45, 0]
    : handle.style === 'press' ? [15, 30, 45, 0]
    : motion.type === 'sip' ? [-10, -18, -26, 0, 12, 20, 30]
    : handle.style === 'loop' && handle.thumbRest ? [10, 20, 30]
    // On a bottle the thumb needs space below the tapered shoulder.
    : handle.steady && handle.style === 'wrap' ? [6, 12, -12]
    // Reaching across the body, the rail runs diagonally through the
    // hand. Rolling around it alone cannot relieve sideways wrist bend.
    : rail && motion.type === 'turn' ? [0, -15, -30, -45, 15, 30, 45]
    : handle.style === 'wrap' && !handle.part.horizontal && !handle.utensil ? [0, 12, -12] : [];
  const pitches = new Set([handle.pitch, ...tips.map(degrees => degrees * DEG)]);
  const options = Array.from(pitches, pitch => ({ ...handle, pitch }));
  if (rail && motion.type === 'path' && motion.poses.some(p => p.offset?.[2] < 0))
    options.push({ ...handle, shallow: true });
  let failure;
  for (const spec of options) {
    try {
      const fit = fitHandle(human, side, spec, parts);
      yield fit;
    } catch (error) {
      if (!(error instanceof GripError)) throw error;
      failure ??= error;
    }
  }
  return failure;
}

// On a round rail the hand can move around the axis without changing the
// finger fit. Choose one purchase for the whole motion. A wrist at its limit
// can still reach the requested point while rolling the thumb into the rail.
function choosePurchase(human, fits, checkpoints, prepare, parts, closeRail, overLid) {
  const candidates = fits.map(({ spec, wrist, turn, retreat, side, held }) => {
    const { part } = spec;
    const axis = part.horizontal ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const centre = spec.orientVessel ? new Vector3() : vec(part.center ?? [0, 0, 0]);
    // Both the overhand grip on a lid and the pinch on a bottle can
    // approach from either side. A seated reach may need the full arc
    // to leave enough forearm rotation for the last part of the turn.
    const angles = spec.shallow ? [0]
      : spec.style === 'cap' || spec.orientVessel || (spec.pour || spec.liftToFace) && spec.style === 'wrap'
      ? Array.from({ length: 23 }, (_, i) => (i - 11) * .14)
      // The thumb and folded index can turn together on the two flat
      // faces of a key. At a high lock this leaves the elbow underneath.
      : spec.highLock ? [0, -.26, .26, -.52, .52]
      : spec.utensil ? Array.from({ length: 16 }, (_, i) => (i - 8) * Math.PI / 8)
      : spec.style === 'scoop' ? [0, Math.PI] // Either broad face of the flat handle.
      : spec.style === 'wrap' && !part.yaw ? [0, .22, -.22, .44, -.44, .66, -.66] : [0];
    const bearings = spec.serving ? mealBearings(spec.style, side, held.length === 3) : [null];
    return angles.flatMap(a => {
      const q = new Quaternion().setFromAxisAngle(axis, a);
      return bearings.map(bearing => ({ cost: 0, work: 0, residual: 0, a, bearing, wrist: wrist.clone().sub(centre).applyQuaternion(q).add(centre),
        turn: q.clone().multiply(turn), retreat: retreat.clone().applyQuaternion(q) }));
    });
  });
  const frames = [];
  for (const t of checkpoints) {
    const { origin, move, p } = prepare(t);
    frames.push({ origin, move, p });
    fits.forEach(({ side, spec, model, palm }, i) => {
      const base = spec.part.fixed ? move.support?.rotation ?? new Quaternion() : move.handRotation ?? move.rotation;
      const elbowPole = elbowHint(human, side, spec);
      for (const option of candidates[i]) {
        if (option.residual > .001) continue;
        const q = mealRotation(base, move.approach, option.bearing);
        const target = { position: option.wrist.clone().applyQuaternion(q).add(spec.part.fixed ? origin : p),
          quaternion: q.clone().multiply(option.turn), elbowPole };
        const arm = solveHandChain(human.skeleton, side, target, { spine: false });
        option.residual = Math.max(option.residual, arm.positionError + .16 * arm.orientationError);
        if (option.residual > .001) option.limit = reachLimit(arm, target);
        let easy = overLid && !i ? easyElbow(human.skeleton, side, target, arm) : null;
        if (easy && palm !== undefined) easy = lidElbow(model, target, arm, easy);
        let cost = easy ? easy.cost : elbowPole || spec.highLock ? comfort(arm) : arm.wristFlex ** 2 + 5 * arm.wristDeviation ** 2 + .4 * arm.pronation ** 2;
        // The pinning grip cannot turn in the hand. Favour a side
        // approach when coming straight in would fold the wrist back.
        if (spec.serving && spec.style === 'cutting') cost += 5 * (arm.wristFlex ** 2 + arm.wristDeviation ** 2);
        // An elbow that swings out during a sip shows more than a bent wrist.
        if (spec.glass) cost += 60 * Math.max(0, .65 + (arm.elbow.y - arm.shoulder.y) / arm.elbow.distanceTo(arm.shoulder)) ** 2;
        option.cost = Math.max(option.cost, cost);
        if (elbowPole && (move.approach === 1 || move.stream > 0 || Math.abs(q.z) > .4))
          option.work = Math.max(option.work, cost);
      }
    });
  }
  const chosen = [];
  for (const [i, fit] of fits.entries()) {
    // Close to the chest, rolling the wrist up by about 25 degrees
    // leaves room for the elbow as the lever moves down and back.
    const rollWeight = i === 0 ? 50 * closeRail : 0;
    // A round lid can be taken from any side. The turn itself decides.
    const loyal = overLid && !i ? .02 : fit.spec.liftToFace || fit.spec.pour ? .16 : 1.6;
    const score = v => v.cost + 2 * v.work + loyal * v.a ** 2
      + rollWeight * (v.a - .44) ** 2
      + (fit.spec.style === 'cutting' ? 1 : 14) * (v.bearing?.lips ?? 0) ** 2 + 10000 * v.residual;
    const fixed = !!fit.spec.part.fixed;
    const adjacent = parts.filter(part => !!part.fixed === fixed && part !== fit.spec.part);
    const other = parts.filter(part => !!part.fixed !== fixed);
    let blocked;
    const best = candidates[i].filter(v => v.residual <= .001).sort((a, b) => score(a) - score(b)).find(option => {
      // A mug can turn as a whole. Its handle stays fixed to the cup.
      const { wrist, turn } = fit.spec.orientVessel ? fit : option;
      blocked = obstruction(fit, adjacent, wrist, turn);
      if (blocked || !other.length) return !blocked;
      for (const { origin, move, p } of frames) {
        const base = move.support?.rotation ?? new Quaternion();
        const active = move.handRotation ?? move.rotation;
        const held = mealRotation(fixed ? base : active, move.approach, option.bearing);
        const inverse = (fixed ? move.rotation : base).clone().invert();
        const local = wrist.clone().applyQuaternion(held).add(fixed ? origin : p).sub(fixed ? p : origin).applyQuaternion(inverse);
        const rotation = inverse.multiply(held).multiply(turn);
        blocked = obstruction(fit, other, local, rotation);
        if (blocked) return false;
      }
      return true;
    });
    if (!best) {
      const nearest = candidates[i].reduce((a, b) => a.residual < b.residual ? a : b);
      const reason = blocked ? blocked + ' is in the way. Leave more room around the handle.' : nearest.limit;
      return { failed: fit, reason, blocked };
    }
    // The fingers stay on the post. Rotate the whole vessel about its
    // centre line, preserving the position of its round rim at the lip.
    if (fit.spec.orientVessel) return { facing: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), best.a) };
    chosen.push({ wrist: best.wrist, turn: best.turn, retreat: best.retreat, bearing: best.bearing, strain: score(best) });
  }
  fits.forEach((fit, i) => Object.assign(fit, chosen[i]));
  return {};
}

// Newtons on either side of what two sides hold, for each kilogram: half the
// weight over a friction of .8, with a margin of 40 %, the upper end of what
// people keep (Johansson & Westling 1984, Exp Brain Res 56:550).
const SQUEEZE = 1.4 * 9.81 / (2 * .8);

export function planManipulation(human, object, options = {}) {
  checkObjectOptions(options, ['hand', 'position', 'pose', 'route', 'supportPoint', 'gravity']);
  const { hand = 'right', position, route } = options;
  const givenPose = options.pose ?? {}, reflex = reflexOf(givenPose);
  const initial = structuredClone(givenPose);
  if (reflex !== undefined) initial.reflex = reflex;
  expectPoseNames(initial);
  let { supportPoint } = options;
  if (supportPoint !== undefined && (!supportPoint?.isVector3 || ![supportPoint.x, supportPoint.y, supportPoint.z].every(Number.isFinite)))
    throw TypeError('Expected supportPoint as a Vector3 with finite coordinates');
  handSide(hand);
  object = structuredClone(object);
  const path = readObject(object, hand);
  const { grips, massKg, effort = 0 } = path;
  const field = resolveGravity(options.gravity ?? human.gravity);
  const weight = path.weight * (field.magnitude / EARTH_GRAVITY);
  grips[0].pour = object.motion.poses?.some(p => p.pour);
  grips[0].liftToFace = object.motion.type === 'sip' || (object.motion.type === 'bite' && !object.motion.handheld);
  const feedsWithFork = object.motion.type === 'cut' && !!object.motion.course;
  const servingHand = feedsWithFork ? 1 : 0;
  if (object.motion.course) grips[servingHand].serving = true;
  if (feedsWithFork) grips[1].liftToFace = true;
  human.setPose(initial);
  const chest = point(human.bones.spine_03);
  const preferred = place(human, hand, path);
  const start = position ? vec(triple(position, 'position')) : preferred;
  const identity = new Quaternion();
  const lift = path.carry.length() ? .46 + .25 * weight : 0;
  const sip = object.motion.type === 'sip';
  const lips = sip || object.motion.type === 'bite' || feedsWithFork ? lipReader(human) : null;
  const held = object.motion.held === true;
  const lateral = grips[0].style === 'lateral';
  const wall = grips[0].part.horizontal || lateral || grips[0].style === 'press';
  const { pose, low, lean: workingLean, bend: crouch } =
    stance(human, initial, start, grips.at(-1), wall, held && !object.motion.ink, sip);
  const sign = hand === 'right' ? -1 : 1;
  // At a close rail the forearm needs room between the handle and the
  // chest. Turn towards a grip across the midline, leaning into a
  // distant reach and drawing back from a close one.
  const rail = grips[0].part.horizontal && object.motion.type === 'turn' && !held && !initial.seat && !initial.base;
  const centre = grips[0].part.center ?? [0, 0, 0];
  const room = rail ? clamp((.38 - start.z - centre[2] + (initial.root?.z ?? 0)) / .16, 0, 1) : 0;
  const beyond = rail ? -sign * (start.x + centre[0] + (grips[0].offset ?? 0) - chest.x) : 0;
  const across = clamp(beyond / .10, 0, 1);
  const bend = 6 * across * (1 - 2 * room) - room * (15 + clamp(initial.joints?.spine?.lean ?? 0, 0, 8));
  const face = 12 * room + across * (14 - 8 * room);
  const closeRail = room * clamp(1 - Math.abs(beyond) / .10, 0, 1);
  // The withdrawing fingers can sweep over the stem even on the
  // working side of the chest. Lift clear before moving sideways.
  const over = rail ? Math.max(room, clamp((beyond + .16) / .10, 0, 1)) : 0;
  const keepLid = object.motion.type === 'turn' && object.motion.rise > 0;
  // From above, any side of a lid will do. Around a tall one the hand keeps
  // to the side it comes from.
  const overLid = keepLid && grips[0].style === 'cap';
  const clearance = keepLid ? Math.min(object.motion.rise, (grips[0].part.height ?? Infinity) / 2) : 0;
  const pen = !!object.motion.ink && held && grips.length === 1 && ['tripod', 'quadrupod'].includes(grips[0].style);
  // Give the hand time to rise to a lock above the resting elbow.
  const highLock = grips[0].style === 'lateral' && low < -.08;
  const lead = path.varied && grips.length > 1 ? .14 : 0;
  const reach = held ? 0 : 1 + lead + .14 * weight + .10 * room + (highLock ? 1.6 * Math.min(-low, .30) : 0);
  // Grip and load overlap. A cup starts to move as the last finger
  // settles, and the fingers loosen as its weight goes into the table.
  const blend = sip && !held ? .115 : 0, work = reach + lift - blend;
  const end = work + path.duration + lift - .8 * blend;
  const choices = grips.map((spec, i) => {
    const side = i ? opposite(hand) : hand;
    const yaw = spec.yawDeg !== undefined ? finite(spec.yawDeg, 'yawDeg') * DEG
      : spec.part.horizontal ? .1 : spec.part.fixed ? .29 : .49 - (path.step ?? 0) * (side === 'left' ? -1 : 1) / 2;
    const orientVessel = sip && spec.style === 'loop' && grips.length === 1;
    const utensil = spec.style === 'tripod' && ['cut', 'bite'].includes(object.motion.type);
    // For a reach well past the centre line, leave wrist travel for
    // the bottom of the turn instead of starting against the limit.
    const glass = sip && spec.style === 'wrap' && spec.part.id === object.motion.rim;
    const pitch = glass ? -8 * DEG
      : !i && beyond > 0 && spec.style === 'wrap' ? (beyond > .12 && room > .5 ? -45 : -15) * DEG
      : spec.style === 'lateral' ? (highLock ? 0 : 15 * DEG)
      : spec.style === 'press' ? (low > .09 ? 38 : low > -.03 ? 27 : 15) * DEG
      : sip && low > .03 && !held ? -16 * DEG
      : spec.liftToFace && (low <= .03 || held) ? -Math.atan(.39)
      // Keep the thumb high on the bottle. A downward angle at the wrist
      // can turn its pad away even with the side of the thumb touching.
      : spec.style === 'wrap' && !spec.part.horizontal && low > .03 && (!keepLid || i && !lead) ? 12 * DEG : 0;
    const handle = { ...spec, yaw, pitch, orientVessel, utensil, writing: pen, highLock: !i && highLock,
      steady: !!lead && spec.part.fixed, opposed: keepLid && spec.style === 'wrap' && !spec.part.horizontal, glass };
    return purchases(human, side, handle, path.parts, object.motion);
  });
  const fits = choices.map(choice => {
    const first = choice.next();
    if (first.done) throw first.value;
    return first.value;
  });
  const wideLid = overLid && lift > 0 && fits[0].palm !== undefined;
  const setDown = keepLid && !held && lift > 0 && fits[0].narrow && object.motion.axis[1] > .99;
  const placed = end + (setDown ? .58 : 0);
  // A hand that has put down a drink takes its time on the way back.
  const leave = sip ? 1.4 : .95, duration = placed + (held ? .25 : leave);
  if (pen) {
    const spine = pose.joints?.spine ?? {};
    human.setPose({ ...pose, joints: { ...pose.joints, spine: { ...spine, lean: (spine.lean ?? 0) + workingLean } } });
  }
  const writing = pen ? fitWriting(human, fits[0], start, path, object.motion.paperDeg?.[hand]) : null;
  if (writing) supportPoint = start.clone().add(new Vector3(hand === 'left' ? -.157 : .102, 0, .016));
  const support = supportPoint && restOnTable(human, opposite(hand), supportPoint, lips ? .2 : 0);
  const settled = support && lips && restOnTable(human, support.side, supportPoint, .58);
  // Start beside each vessel, clear of the table edge. For a jar the
  // stabilising hand reaches across first and the other rises over the lid.
  const pickup = {}, putdown = {};
  if (!held && (sip || grips[0].pour || lift)) {
    const rim = sip && object.parts.find(part => part.id === object.motion.rim);
    const width = rim ? rim.radius : Math.max(...grips.map(g => g.part.radius ?? g.part.half[0]));
    for (const { side } of fits) {
      const x = (side === 'right' ? -1 : 1) * (.12 + width);
      pickup[side] = restOnTable(human, side, start.clone().add(new Vector3(x, path.baseY, -.015)));
      // After a drink the hand comes to lie nearer the body, half closed.
      if (sip) putdown[side] = restOnTable(human, side, start.clone().add(new Vector3(1.10 * x, path.baseY, -.065)), .45);
    }
  }
  // Newtons under each digit that holds something. The thumb bears as much as
  // the fingers together, which share it. A turn takes a firmer grip.
  function pressing(t, move) {
    return Object.fromEntries(fits.map(({ side, held: near, contact, spec }) => {
      const on = near.filter(i => contact[i] < .002);
      const until = keepLid && !spec.part.fixed ? placed : end, closed = held ? 1 : ease((t - reach + .12) / .2) * ease((until - t + .06) / .2);
      const firm = closed * (Math.max(1, spec.part.fixed ? 0 : SQUEEZE * massKg * (field.magnitude / EARTH_GRAVITY)) + 6 * Math.abs(move.effort ?? 0)), fingers = on.filter(i => i).length;
      return [side, Object.fromEntries(on.map(i => [DIGITS[i], i && on.includes(0) ? firm / fingers : firm]))];
    }));
  }
  function prepare(seconds) {
    const t = finite(seconds, 'seconds'), move = path.at(t - work);
    const stroke = writing?.at(move.offset);
    if (stroke) move.rotation.copy(stroke.rotation);
    // Take the strain as the bottle comes up. Start lowering it as
    // soon as the loose cap is lifting away.
    const carryTime = lift + (setDown ? .32 : 0);
    const carry = lift ? ease((t - reach) / carryTime) * ease((end - t) / carryTime) : 0;
    const origin = start.clone().addScaledVector(path.carry, carry);
    const freed = wideLid ? ease((move.lifted * object.motion.rise - clearance) / .04) : 0;
    if (keepLid && lift && grips.length === 2) {
      // The supporting hand draws the jar in and yields a little under
      // torque. Both pieces share this rotation, so the screw advances
      // by the prescribed angle relative to the neck.
      const load = move.effort * carry;
      const shift = move.counter * carry;
      const give = setDown ? .25 * load + .075 * shift : .085 * load;
      // The supporting hand yields against the screw's turn before the
      // lid can move alone, taking some rotation out of the working wrist.
      const follow = wideLid ? 8 * DEG * ease(move.stroke) * (1 - freed) : 0;
      const counter = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.sign(path.step) * (give + follow));
      origin.z -= .015 * carry + .012 * load + .004 * shift;
      origin.x += sign * (.009 * load + .005 * shift);
      move.support = { rotation: counter, offset: new Vector3() };
      move.rotation.premultiply(counter);
      move.handRotation.premultiply(counter);
    }
    // A wide lid starts moving outwards once it has risen clear of the rim.
    const away = setDown ? end - lift - .12 : wideLid ? end - lift - .19 : end;
    const lower = ease((t - away - .27) / (setDown ? placed - away - .27 : .65));
    if (overLid && lift) {
      // Tip the lid towards the hand that turns it and a little to the chest.
      // That forearm then comes in line with its hand while the elbow hangs,
      // and the wrist of the hand around the vessel straightens as well. The
      // tilt comes ahead of the lift, before the first turn takes effect.
      // Once the lid clears the rim, the vessel can come upright on its own.
      const tip = share => new Quaternion().setFromAxisAngle(new Vector3(-Math.cos(65 * DEG), 0, -sign * Math.sin(65 * DEG)), 22 * DEG * share);
      const vesselShare = carry * (1 - freed);
      const vessel = tip(vesselShare * (2 - vesselShare));
      // As it comes down, flatten the wide lid with the lowering forearm.
      const lid = t > end - carryTime ? tip(1 - (wideLid ? lower : lower ** 2)) : tip(carry * (2 - carry));
      move.support ??= { rotation: new Quaternion(), offset: new Vector3() };
      move.support.rotation.premultiply(vessel);
      move.rotation.premultiply(lid);
      move.handRotation.premultiply(lid);
      move.offset.applyQuaternion(lid);
    }
    const p = origin.clone().add(writing ? move.offset.clone().applyQuaternion(writing.paper) : move.offset);
    if (keepLid && !held && object.motion.axis[1] > .99 && (t > away || freed)) {
      // Move sideways before lowering the lid. Let the wrist unwind
      // once it clears the jar, keeping the lid fixed in the fingers.
      const lid = grips[0].part;
      const width = Math.max(...grips.map(g => g.part.radius ?? 0));
      const aside = ease((t - away) / .76);
      // Leave space between the cap and the resting index finger.
      p.x += sign * (setDown ? width + .05 : wideLid ? width + .073 : .075 + 2 * width) * aside;
      p.z -= (wideLid ? .034 : .069) * aside;
      const bottom = (lid.center?.[1] ?? 0) - (lid.height ?? 0) / 2;
      const restY = start.y + path.baseY - bottom + (setDown ? fits[0].overhang : .048);
      p.y += Math.min(0, restY - p.y) * lower;
      const relax = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -.6 * path.step * (wideLid ? freed : aside));
      move.handRotation.premultiply(relax);
      move.rotation.premultiply(relax);
    }
    const on = ease((t - .13) / .77) * ease((duration - t) / .71);
    const watch = feedsWithFork ? origin.clone().add(move.support.offset) : p;
    // The hand knows where the table is. The eyes leave the glass before
    // it lands and the head never bows as far as on the way to it.
    const handed = sip && !held ? ease((t - work - .5 * path.duration) / 1.2) : 0;
    const up = after => sip && !held ? 1 - ease((t - end + .5) / after) : 1;
    const gaze = { target: watch.toArray(), headShare: (sip ? .56 : .74) - .22 * handed, weight: ease(t / .23) * up(.7),
      headWeight: ease(t / .48) * up(1.1) };
    const spine = pose.joints?.spine ?? {};
    // A tall actor bends over a low counter to pick up the jar. As it
    // comes in, straighten enough to clear the forearm across the lid, and
    // stay up until the lid goes down or the arm folds against the chest.
    const upright = overLid && lift && t > end - carryTime ? 1 - lower : carry;
    const straighten = keepLid ? Math.max(0, workingLean - 18) * upright : 0;
    const lean = (spine.lean ?? 0) + workingLean * (1 - (move.approach ?? 0))
      + on * (4 + 5 * weight + 6 * (move.effort ?? 0) - 3 * upright + bend - straighten);
    const twist = (spine.twist ?? 0) - sign * on * (3 + 6 * ((move.stroke ?? 0) * effort - (move.effort ?? 0)) + face);
    const entry = { ...pose, gaze, joints: { ...pose.joints, spine: { ...spine, lean, twist } } };
    if (setDown) {
      const breath = sampleBreathing(t);
      entry.joints.spine.lean -= 120 * breath.lift + 35 * breath.abdomen;
      entry.joints.spine.twist += sign * move.counter * carry;
    }
    if (sip) {
      sipping(entry, move);
      if (crouch) {
        const legs = lowerBody(crouch * (1 - move.approach));
        for (const [joint, value] of Object.entries(legs)) if (!initial.joints?.[joint]) entry.joints[joint] = value;
      }
    } else if (lips) eating(entry, move);
    if (lips) {
      // The chest quiets during a swallow. The neck straightens briefly
      // before the head settles back over the glass or the plate.
      const swallow = move.swallow ?? 0;
      const life = sampleEyeLife(t, { seed: object.motion.type });
      entry.morphs = { ...entry.morphs, blink: Math.max(entry.morphs.blink ?? 0, life.blink) };
      entry.eyes = { yaw: entry.eyes.yaw + life.eyes.yaw, pitch: entry.eyes.pitch + life.eyes.pitch };
      const breath = sampleBreathing(t, { breathDepth: 1 - .7 * swallow });
      entry.joints.spine.lean -= 120 * breath.lift + 35 * breath.abdomen;
      const neck = entry.joints.neck;
      entry.joints.neck = { ...neck, pitch: (neck?.pitch ?? 0) - 4.5 * swallow };
      for (const name of ['clavicle_l', 'clavicle_r']) {
        const collar = entry.joints[name];
        entry.joints[name] = { ...collar, lift: (collar?.lift ?? 0) + 380 * breath.lift };
      }
    }
    if (isAdult(human)) entry.fingerForce = { ...pressing(t, move), ...initial.fingerForce };
    human.setPose(entry);
    let walking;
    if (route) {
      walking = evaluateLocomotionPose(human.skeleton, route, t);
      const shift = point(human.bones.spine_03).sub(chest);
      origin.add(shift);
      p.add(shift);
    }
    if (move.support) origin.add(move.support.offset);
    if (lips && move.approach) (sip ? meetRim : meetBite)(feedsWithFork ? origin : p, move, lips);
    return { origin, move, p, entry, walking, t, stroke };
  }
  const checks = [reach, ...path.checkpoints.map(t => t + work), end];
  if (lateral && object.motion.type === 'turn')
    checks.push(work + (path.checkpoints[1] + path.checkpoints[2]) / 2);
  let facing;
  while (!writing) {
    const result = choosePurchase(human, fits, checks, prepare, path.parts, closeRail, overLid);
    if (!result.failed) { facing = result.facing; break; }
    const { failed, reason, blocked } = result;
    const i = fits.findIndex(f => f.side === failed.side);
    const next = choices[i].next();
    if (next.done) {
      const error = RangeError('No reachable grip for ' + failed.side + ' hand on ' + failed.spec.part.id + '. ' + reason);
      // Move the standing figure to reproduce the default horizontal
      // reach. The caller keeps the fitting and the floor where they are.
      if (position && !blocked && !route && !held && !initial.seat && !initial.base &&
          !initial.root?.yaw && start.z > chest.z && Math.abs(start.y - preferred.y) < .20 &&
          Math.hypot(start.x - preferred.x, start.z - preferred.z) > .001) {
        const x = (initial.root?.x ?? 0) + start.x - preferred.x;
        const z = (initial.root?.z ?? 0) + start.z - preferred.z;
        error.suggestedRoot = { ...initial.root, x, z };
        error.message += ' Try standing at x = ' + x.toFixed(3) + ' m, z = ' + z.toFixed(3) + ' m.';
      }
      throw error;
    }
    fits[i] = next.value;
  }
  // A glass can be held at several slants. Take the one that leaves the
  // elbow lowest and the wrist straightest through the whole drink.
  if (fits.length === 1 && fits[0].spec.glass) for (const fit of choices[0]) {
    if (!choosePurchase(human, [fit], checks, prepare, path.parts, closeRail).failed && fit.strain < fits[0].strain) fits[0] = fit;
  }
  const capSpread = .15;
  function aim(seconds) {
    const { origin, move, p, entry, walking, t, stroke } = prepare(seconds);
    if (facing) move.rotation.multiply(facing);
    if (move.meal) {
      const tool = move.support ?? move;
      const { bearing } = fits[servingHand];
      tool.rotation = mealRotation(tool.rotation, move.approach, bearing);
      if (move.meal.pin) move.meal.pin = pinned(move.meal.pin, bearing);
    }
    const targets = {}, hands = {};
    for (const fit of fits) {
      const { side, model, wrist, turn, retreat, spec, rest, fingers } = fit;
      const base = spec.part.fixed, shift = base ? lead || .12 : 0, delay = base ? 0 : lead;
      const keep = !base && keepLid;
      const release = keep ? placed : end;
      // The wrist and fingers share the reach. Start wrapping while
      // still travelling, then leave by a lower, narrower arc.
      const arriving = t < reach, leaving = t > release && (!keep || setDown);
      const glass = sip && spec.style === 'wrap';
      // The thumb round a vessel lets go before the arm swings away.
      const progress = held ? 1 : arriving ? ease((t - .04 - delay) / (reach - (glass ? .17 : .34) - shift - delay))
        : leaving ? ease((release + leave - t - shift) / (glass ? 1.1 : sip ? .98 : base && keepLid ? .45 : .62)) : 1;
      const shape = 1 - (1 - progress) ** 2;
      const separate = leaving && !!fit.release;
      const curve = separate ? fit.release : fingers;
      const releaseTime = curve.clock.duration, closeTime = Math.max(.54, releaseTime);
      const closed = held ? 1 : arriving ? ease((t + shift - reach + closeTime) / closeTime)
        : leaving ? ease((release + releaseTime + shift - t) / releaseTime) : 1;
      const reset = base || fit.narrow ? 0 : move.open ?? 0;
      const spread = fit.narrow ? move.returning : 0;
      // During a reset the pads slide just clear of the skirt. The hand
      // stays curled around the lid, ready for the next purchase.
      const open = spread ? .5 * spread
        : curve.clock.at(1 - closed * (1 - reset * (keep || spec.style === 'cap' ? capSpread : 1)));
      const q = base ? move.support?.rotation ?? identity : move.handRotation ?? move.rotation;
      const withdraw = withdrawal(open, separate);
      const position = (stroke?.wrist ?? wrist).clone().addScaledVector(retreat, withdraw);
      const quaternion = turn.clone();
      const digits = stroke?.values ?? curve(open);
      // Lift over the rail before sweeping the open hand past the stem.
      if (spec.part.horizontal) position.y += over * .065 * withdraw;
      position.applyQuaternion(q).add(base ? origin : p);
      quaternion.premultiply(q);
      const restPose = leaving && putdown[side] || pickup[side];
      if (progress < 1) {
        position.lerp(restPose?.target.position ?? point(model.hand), 1 - progress);
        const sweep = sip ? (arriving ? .05 : .095) : arriving ? .27 : .17;
        position.x += (side === 'left' ? 1 : -1) * sweep * progress * (1 - progress);
        if (spec.part.horizontal) {
          // A close rail leaves no room to draw back towards the chest on the way in.
          position.z -= (arriving ? .45 * (1 - room) : .31) * progress * (1 - progress);
          position.y += over * .6 * progress * (1 - progress);
        }
        if (restPose) {
          // A hand leaving a vertical loop still has hooked fingertips
          // until it has rolled palm down beside the mug.
          const height = sip && spec.style !== 'loop' ? (arriving ? .16 : .09)
            : arriving ? (sip ? .20 : .34) : sip && spec.style === 'loop' ? .16 : .26;
          position.y += height * progress * (1 - progress);
          // Draw back towards the body, not up over the rim again.
          if (sip && leaving) position.z -= .07 * progress * (1 - progress);
        } else if (spec.style === 'cap' || spec.style === 'loop' || spec.style === 'wrap' && !spec.part.horizontal) {
          const arc = progress * (1 - progress);
          position.y += .62 * arc;
          position.z -= .51 * arc;
        }
        quaternion.slerp(restPose?.target.quaternion ?? model.hand.getWorldQuaternion(new Quaternion()),
          1 - (sip && leaving ? Math.sqrt(progress) : sip || separate ? progress : shape));
      }
      const startValues = restPose?.values ?? rest;
      // The thumb comes in low over the handle and stays bent on the way out.
      const low = sip && spec.style === 'loop' && open ? curve(0) : null;
      const values = stroke?.values ?? digits.map((v, i) =>
        startValues[i] + shape * ((low && model.angles[i].digit === 'thumb' ? v + .6 * (low[i] - v) : v) - startValues[i]));
      // Arm clearance uses the actual fingertips, including a curled grip.
      model.apply(values);
      // The nib and the screw thread constrain the wrist. Once the lid
      // clears the neck, let it follow the hand without raising the elbow.
      const threaded = spec.style === 'cap' && keep && (move.lifted * object.motion.rise < clearance || setDown && t > placed - .36);
      const turning = wall && (!spec.highLock || progress === 1);
      // A hand that has let go of a drink turns as the arm likes. Held to its
      // course, it would throw the elbow out to the side.
      const loose = sip && leaving && progress < 1;
      // A small wrist error lifts the thumb off a table knife or moves
      // the far end of a long utensil clear of the lips.
      const flatware = spec.style === 'cutting' || spec.serving;
      targets[side] = { position, quaternion, elbowPole: elbowHint(human, side, spec), contact: progress,
        holdOrientation: !!writing || flatware || !held && (turning || sip && !loose || spec.pour || threaded) };
      hands[side] = { open: spread || open, values, part: spec.part.id };
    }
    if (support) {
      const target = { ...support.target, contact: 1 };
      let values = support.values;
      if (settled) {
        // The idle hand draws in as the other one rises. Both endpoint
        // poses rest on the table, measured on this figure's fingers.
        const u = .62 * move.approach + .19 * (1 - Math.cos(1.7 * t));
        values = values.map((v, i) => v + u * (settled.values[i] - v));
        target.position = target.position.clone().lerp(settled.target.position, u);
        target.quaternion = target.quaternion.clone().slerp(settled.target.quaternion, u);
        target.position.z -= .016 * u;
        target.position.x += sign * .007 * Math.sin(1.13 * t);
      }
      support.model.apply(values);
      targets[support.side] = target;
    }
    return { origin, move, p, entry, walking, t, hands, targets };
  }
  // The target function reads the pose set for this exact instant, both
  // while planning the elbow paths and on an arbitrary seek in playback.
  let frame, motion;
  const planArms = retry => planArmMotion(human.skeleton, () => frame.targets, {
    to: duration, step: 1 / 15, spine: false, pose(t) {
      frame = aim(t);
      if (!retry && !writing && !keepLid && !lateral && !(sip && !held) && !grips[0].pour) return;
      // Guide the whole path through grasps that leave some wrist travel.
      // A feasible elbow at one instant supplies a preference only. The
      // planner smooths it along with the reach and the other arm.
      const side = retry ?? hand;
      const target = frame.targets[side];
      const arm = solveHandChain(human.skeleton, side, target, { spine: false });
      let pole = arm.elbow.clone();
      if (overLid && side === hand) {
        const easy = easyElbow(human.skeleton, side, target, arm);
        pole = wideLid ? lidElbow(fits[0].model, target, arm, easy).elbow : easy.elbow;
      } else if (!retry && !overLid && !lateral) {
        const along = fits[0].model.palm.along.clone().applyQuaternion(target.quaternion);
        const straight = target.position.clone().addScaledVector(along, -arm.elbow.distanceTo(arm.position));
        pole.lerp(straight, fits[0].spec.glass ? .50 : sip ? .61 : .38);
      }
      frame = aim(t);
      frame.targets[side].elbowPole = pole;
    },
  });
  function sample(seconds) {
    frame = aim(seconds);
    const { origin, move, p, entry, walking, t, hands, targets } = frame;
    let arms = motion.solve(t);
    if (lateral) {
      // When the wrist gives a little on the turn, the narrow pinch can
      // shift across the bow's thickness even with the wrist in place.
      // Centre the pinch along the bow's normal and leave the key in its lock.
      const { spec } = fits[0], target = targets[hand], actual = arms[hand];
      const centre = vec(spec.part.center ?? [0, 0, 0]).applyQuaternion(move.rotation).add(p);
      const normal = new Vector3(0, 1, 0).applyQuaternion(move.rotation);
      const carried = centre.clone().sub(target.position).applyQuaternion(target.quaternion.clone().invert())
        .applyQuaternion(actual.quaternion).add(actual.position);
      const correction = clamp(centre.sub(carried).dot(normal), -.002, .002)
        * target.contact * ease(1 - hands[hand].open / .18);
      if (Math.abs(correction) > .00003) {
        target.position.addScaledVector(normal, correction);
        arms = motion.solve(t);
      }
    }
    for (const side of Object.keys(targets)) arms[side].orientationError /= DEG;
    // Keep the planned elbow path even at a wrist limit. In free space
    // the tool, vessel or loose lid follows the grip. At the table its
    // position belongs to the surface again.
    // Once the skirt has cleared the lip, the whole lid can tilt with
    // the wrist. The rest of the lift no longer follows the screw axis.
    const carry = sip ? held ? 1 : ease(Math.min(t - work, end - t) / .1)
      : grips[0].pour ? ease(move.offset.y / .015)
      : keepLid ? ease(move.lifted * object.motion.rise / clearance) * (setDown ? ease((placed - t) / .28) : 1)
      // The dish guides a fork or spoon only as it enters and leaves
      // the food. By the time it clears the rim the grip carries it.
      : object.motion.type === 'bite' && !move.handheld ? ease(move.approach / .12) : 0;
    if (carry) {
      const actual = arms[hand], target = targets[hand];
      const delta = actual.quaternion.clone().multiply(target.quaternion.clone().invert());
      if (carry < 1) delta.slerp(identity, 1 - carry);
      p.sub(target.position).applyQuaternion(delta).add(target.position.clone().lerp(actual.position, carry));
      move.rotation.premultiply(delta);
    }
    if (setDown && t > placed) {
      const fall = Math.min(fits[0].overhang, .5 * field.magnitude * (t - placed) ** 2);
      if (field.earth) p.y -= fall;
      else if (fall) p.addScaledVector(field.vector, fall / field.magnitude);
    }
    return { pose: entry, hands, arms, walking, eaten: move.eaten, mouthful: move.mouthful, meal: move.meal && { ...move.meal, table: start.toArray() },
      fixed: rigid(origin, writing?.paper ?? move.support?.rotation ?? identity), moving: rigid(p, move.rotation),
      angleDeg: move.angle === undefined ? undefined : move.angle / DEG, approach: move.approach,
      fill: move.fill, stream: move.stream, segment: move.segment, progress: move.progress };
  }
  const plan = { sample, duration, contact: reach, release: end, fits, bites: path.bites?.map(t => t + work) };
  function attempt(side) {
    motion = planArms(side);
    return checkObjectMotion(human, plan);
  }
  let miss = attempt();
  if (!miss) return plan;
  // First follow the elbow of the feasible single-frame solution more
  // closely. A pinch can also approach the key at another angle.
  miss = attempt(miss.side);
  if (!miss) return plan;
  if (grips[0].style === 'lateral' && fits.length === 1) {
    for (const fit of choices[0]) {
      if (choosePurchase(human, [fit], checks, prepare, path.parts, closeRail).failed) continue;
      fits[0] = fit;
      miss = attempt();
      if (!miss) return plan;
    }
  }
  const part = fits.find(f => f.side === miss.side)?.spec.part ?? grips[0].part;
  throw RangeError('No reachable grip for ' + miss.side + ' hand on ' + part.id + '. ' + miss.reason);
}
