// A parcel taken from a low support and carried with two hands. The
// shoulder girdle takes the load while both palms follow one rigid box.
import { Quaternion, Vector3 } from 'three';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { checkTime, dimensions, fitHand, hold, pair, setHips, setTrunk } from './activity-pose.mjs';
import { carriedLoad } from './carried-load.mjs';
import { clamp, degree, sign, smooth } from './footstep-plan.mjs';
import { planFootsteps, poseWalk } from './footstep-pose.mjs';
import { fitDepth, liftTechnique, lumbarLoad } from './lift-technique.mjs';
import { face, poseLeg, rotation, sides, X, Y, Z } from './locomotion-rig.mjs';
import { SPINE } from './walking-mood.mjs';

// Body mass in kilograms that the share of the box is taken of.
const PERSON = 70;

export function planBoxLift(options) {
  expectOptions(options, ['skeleton', 'position', 'yaw', 'width', 'height', 'depth', 'mass', 'liftDuration', 'distance', 'speed', 'fatigue'], 'lift option');
  const { skeleton, position = {}, yaw = 0, mass = 6, distance = 0, fatigue = 0 } = options;
  const { x = 0, z = 0 } = position;
  const body = dimensions(skeleton), { rig, length: L } = body;
  const { width = .51 * L, height = .31 * L, depth = .34 * L,
    liftDuration = 1.38 + .043 * mass, speed = 1.18 - .023 * mass } = options;
  expectNumbers({ x, z, yaw, width, height, depth, mass, liftDuration, distance, speed, fatigue }, 'box lift');
  if (fatigue < 0 || fatigue > 1) throw RangeError('Expected fatigue from 0 to 1');
  if (mass < 0 || mass > 20 || distance < 0 || speed <= 0 || liftDuration < .8 ||
      width < .36 * L || width > .68 * L || height < .18 * L || height > .44 * L || depth < .23 * L || depth > .42 * L)
    throw RangeError('Invalid load, box dimensions, distance, speed or lift duration');
  const startPos = { x, z }, targetPos = { x: x - distance * Math.sin(yaw), z: z + distance * Math.cos(yaw) };
  const walk = planFootsteps({ skeleton, startPos, targetPos, startYaw: yaw, targetYaw: yaw,
    stanceWidth: .36 * L, speed, armSwing: false, variability: 0, carrying: carriedLoad({ as: 'box', share: mass / PERSON }, { always: true }) });
  const plan = { ...body, walk, mass, size: new Vector3(width, height, depth), liftDuration, fatigue, technique: liftTechnique(0, mass / 20),
    duration: liftDuration + walk.duration, fits: pair(side => fitHand(rig, side)) };
  return fatigue ? tire(skeleton, plan) : plan;
}

// The parcel stands where it does for a straight back, so both lifts can be compared.
function tire(skeleton, plan) {
  const start = poseBody(skeleton, plan, 0), box = start.center, technique = liftTechnique(plan.fatigue, plan.mass / 20);
  const reachFor = drop => { const { shoulder } = poseBody(skeleton, { ...plan, technique: { ...technique, drop } }, 0); return shoulder.distanceTo(box); };
  technique.drop = fitDepth(reachFor, start.shoulder.distanceTo(box), technique);
  const tired = { ...plan, technique };
  return { ...tired, shift: box.clone().sub(poseBody(skeleton, tired, 0).center) };
}

// Everything but the arms, and where the box is.
function poseBody(skeleton, plan, seconds) {
  const { rig, length: L, liftDuration, arm, mass, size, walk, technique, shift } = plan;
  const time = clamp(seconds, 0, plan.duration), u = time / liftDuration;
  // Extend the knees first, straighten the trunk last. Work backwards
  // from the walk's exact starting stance so there is no step at release.
  const frame = poseWalk(skeleton, walk, Math.max(0, time - liftDuration), { arms: false });
  const { feet, yaw } = frame, facing = face(yaw), load = mass / 20;
  const bend = technique.bend(u), bow = technique.bow(u);
  const turn = rig.pelvis.b.getWorldQuaternion(new Quaternion()).multiply(rig.pelvis.q.clone().invert());
  if (bend) {
    const hips = feet.left.hip.clone().lerp(feet.right.hip, .5);
    hips.addScaledVector(Z.clone().applyQuaternion(facing), -technique.back * L * bend);
    hips.y -= technique.drop * L * bend;
    turn.slerp(facing.clone().multiply(rotation(X, technique.tilt)), bend);
    frame.pelvis = setHips(rig, hips, turn);
    for (const side of sides) {
      const foot = feet[side], leg = rig[side];
      foot.hip = leg.offset.clone().applyQuaternion(turn).add(frame.pelvis);
      poseLeg(leg, foot, yaw - sign(side) * .34 * bend);
    }
  }
  // Carrying, the trunk leans back under the box as in every walk with one.
  const lean = (2 * degree + SPINE * walk.carriedLean) * (1 - bow) + technique.lean * degree * bow;
  const orientation = face(frame.chestYaw);
  setTrunk(rig, orientation, turn, lean, (.04 + .54 * bow));
  const shoulder = plan.shoulders();
  const ahead = .31 * arm + .5 * size.z + .07 * arm * bow;
  const center = shoulder.clone().addScaledVector(Z.clone().applyQuaternion(orientation), ahead);
  center.y -= arm * (.58 + .15 * bow + .04 * load);
  if (shift) center.addScaledVector(shift, bow);
  return { time, u, frame, bow, lean, orientation, shoulder, center };
}

export function evaluateBoxLift(skeleton, plan, seconds) {
  checkTime(skeleton, plan, seconds);
  const { rig, mass, size } = plan, { time, u, frame, bow, lean, orientation, shoulder, center } = poseBody(skeleton, plan, seconds), { feet } = frame;
  const hands = {}, force = new Vector3(0, -4.905 * mass, 0);
  for (const side of sides) {
    const k = sign(side), out = new Vector3(k, 0, 0).applyQuaternion(orientation);
    const palm = center.clone().addScaledVector(out, .5 * size.x).addScaledVector(Y, -.105 * size.y);
    const pole = palm.clone().add(new Vector3(k * .13, -.15, -.4).applyQuaternion(orientation));
    const grip = orientation.clone().multiply(rotation(X, .41 * bow + .06));
    hands[side] = hold(rig, side, plan.fits[side], palm, grip, pole, force);
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { time, phase: u < .06 ? 'brace' : u < 1 ? 'lift' : 'carry', lean, pelvis: frame.pelvis, feet, hands, center, orientation, back: lumbarLoad(rig, shoulder, center, mass) };
}
