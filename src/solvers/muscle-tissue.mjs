// Runtime secondary anatomical deformations:
// 1. Smooth forearm pronation/supination twist redistribution across elbow -> wrist
//    for all posing paths (setPose, hand-ik, lap-hands) without wrist candy-wrapper
//    pinching or elbow silhouette distortion, with the bend of the wrist on a curve.
// 2. Load- and pose-driven muscle tension (biceps, triceps, forearm flexors, deltoid,
//    trapezius, sternocleidomastoid, quadriceps, gastrocnemius), modulated by build.
// 3. Volume-preserving seated thigh/glute and backrest soft-tissue compression against
//    a support plane, cooperating cleanly with garments and never penetrating the plane.
// Zero base GLB changes and zero shader attribute, varying, or texture-unit additions.
import { Float32BufferAttribute, MathUtils, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import {
  baseGeometry, faces, knownFigure, mountGeometry, releaseShared, shareGeometry, unmountGeometry,
} from '../shared/own-geometry.mjs';
import { isAdult } from '../shared/grown.mjs';
import { upload } from '../shared/upload.mjs';
import { compressSoftTissue, sampleSoftTissue } from './soft-tissue.mjs';
import { unposed } from '../shared/own-geometry.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const SIDES = [['l', 1, 'left'], ['r', -1, 'right']];
const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);
const Z_AXIS = new Vector3(0, 0, 1);

export const MUSCLE_GROUPS = Object.freeze([
  'biceps', 'triceps', 'forearm', 'deltoid', 'trapezius', 'neck', 'quadriceps', 'gastrocnemius',
]);

// Maximum anatomical surface displacement per muscle group in metres (at full
// athletic activation = 1.0). Kept subtle and grounded so limbs never balloon.
const MUSCLE_PEAK = {
  biceps: 0.0052,
  triceps: 0.0044,
  forearm: 0.0032,
  deltoid: 0.0046,
  trapezius: 0.0036,
  neck: 0.0022,
  quadriceps: 0.0054,
  gastrocnemius: 0.0052,
};

function finite(value, label = 'value') {
  if (!Number.isFinite(value)) throw new TypeError(`Expected a finite number for ${label}`);
  return value;
}

function unit(value, label = 'value') {
  if (finite(value, label) < 0 || value > 1) throw new RangeError(`Expected ${label} between 0 and 1`);
  return value;
}

function gaussian(d) {
  return Math.exp(-d * d);
}

function sideKey(side) {
  if (side === 'l' || side === 'left') return 'l';
  if (side === 'r' || side === 'right') return 'r';
  throw new RangeError('Expected left or right side');
}

function boneIndexMap(skeleton) {
  return new Map(skeleton.bones.map((bone, i) => [bone.name, i]));
}

function bindMatrixOf(skeleton, index, name) {
  const i = index.get(name);
  if (i === undefined) return null;
  return skeleton.boneInverses[i].clone().invert();
}

function bindPosOf(skeleton, index, name) {
  const m = bindMatrixOf(skeleton, index, name);
  return m ? new Vector3().setFromMatrixPosition(m) : null;
}

function rotationOf(matrix, target = new Quaternion()) {
  return target.setFromRotationMatrix(new Matrix4().extractRotation(matrix)).normalize();
}

// Signed twist angle (radians in (-pi, pi]) of a pure rotation `q` about unit `axis`.
function twistAngle(q, axis) {
  const dot = q.x * axis.x + q.y * axis.y + q.z * axis.z;
  let angle = 2 * Math.atan2(dot, q.w);
  if (angle > Math.PI) angle -= 2 * Math.PI;
  if (angle <= -Math.PI) angle += 2 * Math.PI;
  return angle;
}

// Smooth monotonic anatomical pronation/supination twist distribution along the
// forearm from elbow (t = 0) to carpal joint (t = 1). Zero derivative at both ends
// keeps the elbow silhouette completely stable and meets the wrist seamlessly.
export function forearmTwistProfile(t, angle = 0) {
  finite(t, 't');
  finite(angle, 'angle');
  const share = smoothstep(t, 0.04, 0.96);
  return { share, twist: angle * share };
}

// The skin takes up the bend of the wrist over this share of the forearm's length on
// each side of the joint. Its middle line is a curve that leaves along the forearm and
// arrives along the hand, so neither side folds to an edge.
const WRIST_BEND = 0.1;

// How far the skin at station `t` has turned with the hand, in radians. `shift` receives
// how far that turn about the wrist still leaves it from the curve.
function bendWrist(t, { bend, forearmAxis, handAxis, length }, shift) {
  const u = clamp((t - 1) / (2 * WRIST_BEND) + 0.5, 0, 1), reach = WRIST_BEND * length;
  shift.set(0, 0, 0);
  if (u === 0 || u === 1) return u * bend;
  shift.addScaledVector(forearmAxis, 1 - u).addScaledVector(handAxis, u).normalize();
  const angle = forearmAxis.angleTo(shift);
  shift.multiplyScalar((1 - 2 * u) * reach).addScaledVector(forearmAxis, -((1 - u) ** 2) * reach).addScaledVector(handAxis, u * u * reach);
  return angle;
}

// How far a forearm or its hand is turned or bent, in radians. The correction grows from
// the first bit of it: the light would jump if it waited for a turn large enough to see.
const turnOf = ({ total, elbow, bend }) => Math.max(Math.abs(total), Math.abs(elbow), bend);
const isTurned = info => turnOf(info) > 1e-5;

// Measure current pronation/supination axial twist across upperarm -> lowerarm -> hand
// from any posing path (setPose, hand-ik, lap-hands, arm-motion, touch).
export function measureForearmTwist(skeleton, side) {
  if (!skeleton?.bones?.length) throw new TypeError('Expected a Three.js Skeleton');
  const s = sideKey(side);
  const index = boneIndexMap(skeleton);
  const req = ['upperarm_' + s, 'lowerarm_' + s, 'hand_' + s];
  for (const name of req) {
    if (!index.has(name)) throw new RangeError('Missing arm joint ' + name);
  }
  const upperBone = skeleton.bones[index.get('upperarm_' + s)];
  const lowerBone = skeleton.bones[index.get('lowerarm_' + s)];
  const handBone = skeleton.bones[index.get('hand_' + s)];
  upperBone.updateWorldMatrix(true, false);
  lowerBone.updateWorldMatrix(false, false);
  handBone.updateWorldMatrix(false, false);

  const upperBind = bindMatrixOf(skeleton, index, 'upperarm_' + s);
  const lowerBind = bindMatrixOf(skeleton, index, 'lowerarm_' + s);
  const handBind = bindMatrixOf(skeleton, index, 'hand_' + s);

  const elbowBindPos = new Vector3().setFromMatrixPosition(lowerBind);
  const wristBindPos = new Vector3().setFromMatrixPosition(handBind);
  const bindAxis = wristBindPos.clone().sub(elbowBindPos);
  const bindLength = bindAxis.length();
  if (!(bindLength > 1e-6)) throw new RangeError('Zero-length forearm segment');
  bindAxis.divideScalar(bindLength);

  // Delta rotations from bind pose into posed world space.
  const dUpper = rotationOf(upperBone.matrixWorld).multiply(rotationOf(upperBind).invert()).normalize();
  const dLower = rotationOf(lowerBone.matrixWorld).multiply(rotationOf(lowerBind).invert()).normalize();
  const dHand = rotationOf(handBone.matrixWorld).multiply(rotationOf(handBind).invert()).normalize();

  const elbowPos = new Vector3().setFromMatrixPosition(lowerBone.matrixWorld);
  const wristPos = new Vector3().setFromMatrixPosition(handBone.matrixWorld);
  const forearmAxis = wristPos.clone().sub(elbowPos);
  const length = forearmAxis.length();
  if (length > 1e-6) forearmAxis.divideScalar(length);
  else forearmAxis.copy(bindAxis).applyQuaternion(dLower).normalize();

  // Untwisted forearm direction carried by upperarm alone.
  const restInUpper = bindAxis.clone().applyQuaternion(dUpper).normalize();
  const elbowSwing = new Quaternion().setFromUnitVectors(restInUpper, forearmAxis);
  const elbowTwistQ = dLower.clone().multiply(dUpper.clone().invert()).multiply(elbowSwing.clone().invert()).normalize();
  const elbow = twistAngle(elbowTwistQ, forearmAxis);

  // Wrist relative rotation decomposed into swing (flexion/deviation) * axial twist.
  const wristRel = dHand.clone().multiply(dLower.clone().invert()).normalize();
  const handAxis = forearmAxis.clone().applyQuaternion(wristRel).normalize();
  const wristSwing = new Quaternion().setFromUnitVectors(forearmAxis, handAxis);
  const wristTwistQ = wristSwing.clone().invert().multiply(wristRel).normalize();
  const wrist = twistAngle(wristTwistQ, forearmAxis);
  const bend = forearmAxis.angleTo(handAxis);
  const bendAxis = new Vector3(wristSwing.x, wristSwing.y, wristSwing.z).normalize();

  // Measure actual axial twist of every helper/twist bone on this forearm
  // (never assume whether driveHelpers/turnFolds ran after hand-ik or lap-hands).
  const helperTwists = {};
  for (const tag of ['lowerarm_half_', 'lowerarm_fold_', 'lowerarm_twist_01_', 'lowerarm_twist_02_']) {
    const name = tag + s;
    if (!index.has(name)) continue;
    const bone = skeleton.bones[index.get(name)];
    bone.updateWorldMatrix(false, false);
    const bindM = bindMatrixOf(skeleton, index, name);
    const dHelper = rotationOf(bone.matrixWorld).multiply(rotationOf(bindM).invert()).normalize();
    const helperAxis = bindAxis.clone().applyQuaternion(dHelper).normalize();
    const hSwing = new Quaternion().setFromUnitVectors(restInUpper, helperAxis);
    const q = dHelper.clone().multiply(dUpper.clone().invert()).multiply(hSwing.clone().invert()).normalize();
    helperTwists[name] = twistAngle(q, helperAxis);
  }

  const total = elbow + wrist;
  return {
    side: s === 'l' ? 'left' : 'right',
    total,
    elbow,
    wrist,
    degrees: total * RAD,
    elbowPos,
    wristPos,
    forearmAxis,
    handAxis,
    bend,
    bendAxis,
    length,
    helperTwists,
  };
}

// Drive optional lowerarm_twist_01/02 bones smoothly if present on a skeleton,
// and report measured twist across both forearms.
export function distributeForearmTwist(skeleton, { sides = ['left', 'right'] } = {}) {
  if (!skeleton?.bones?.length) throw new TypeError('Expected a Three.js Skeleton');
  const index = boneIndexMap(skeleton);
  const result = {};
  for (const side of sides) {
    const s = sideKey(side);
    const info = measureForearmTwist(skeleton, s);
    const shares = [
      ['lowerarm_twist_01_' + s, forearmTwistProfile(1 / 3, info.total).twist],
      ['lowerarm_twist_02_' + s, forearmTwistProfile(2 / 3, info.total).twist],
    ];
    let driven = false;
    for (const [name, targetTwist] of shares) {
      if (!index.has(name)) continue;
      const bone = skeleton.bones[index.get(name)];
      const parent = bone.parent;
      if (!parent) continue;
      const bindLocal = bindMatrixOf(skeleton, index, parent.name).invert().multiply(bindMatrixOf(skeleton, index, name));
      const restQ = rotationOf(bindLocal);
      // Parent is typically lowerarm_s (which carries `info.elbow`).
      const parentTwist = parent.name === 'lowerarm_' + s ? info.elbow : 0;
      const delta = targetTwist - parentTwist;
      const localAxis = info.forearmAxis.clone().applyQuaternion(rotationOf(parent.matrixWorld).invert()).normalize();
      bone.quaternion.setFromAxisAngle(localAxis, delta).multiply(restQ).normalize();
      bone.updateMatrixWorld(true);
      driven = true;
    }
    result[info.side] = driven ? measureForearmTwist(skeleton, s) : info;
  }
  return result;
}

function readSideValue(value, sideName, fallback = 0) {
  if (value == null) return fallback;
  if (typeof value === 'number') return unit(value, 'load');
  if (typeof value === 'object') {
    const v = value[sideName] ?? value[sideName[0]];
    return v == null ? fallback : unit(v, sideName);
  }
  throw new TypeError('Expected a number or { left, right } object');
}

function inferBuildParams(figure, options = {}) {
  const recipe = figure?.recipe ?? {};
  const morphs = recipe.morphs ?? {};
  let athleticism = 0.5;
  if (recipe.build === 'muscular') athleticism = 0.95;
  else if (recipe.build === 'athletic') athleticism = 0.85;
  else if (recipe.build === 'lean') athleticism = 0.58;
  else if (recipe.build === 'broad') athleticism = 0.55;
  else if (recipe.build === 'soft') athleticism = 0.3;
  const muscleMorph = morphs.muscle ?? morphs.muscular;
  if (Number.isFinite(muscleMorph)) athleticism = clamp(athleticism + 0.45 * muscleMorph, 0, 1);

  let bodyFat = 0.45;
  if (recipe.build === 'lean') bodyFat = 0.2;
  else if (recipe.build === 'athletic' || recipe.build === 'muscular') bodyFat = 0.28;
  else if (recipe.build === 'broad') bodyFat = 0.62;
  else if (recipe.build === 'soft') bodyFat = 0.82;
  if (Number.isFinite(morphs.weight)) bodyFat = clamp(bodyFat + 0.35 * morphs.weight, 0, 1);
  if (Number.isFinite(morphs.body_fat_soft)) bodyFat = clamp(bodyFat + 0.25 * morphs.body_fat_soft, 0, 1);
  if (Number.isFinite(recipe.bodyFat?.overall)) bodyFat = clamp(0.5 + 0.5 * recipe.bodyFat.overall, 0, 1);

  return {
    athleticism: options.athleticism == null ? athleticism : unit(options.athleticism, 'athleticism'),
    bodyFat: options.bodyFat == null ? bodyFat : unit(options.bodyFat, 'bodyFat'),
    muscleTone: options.muscleTone == null ? athleticism : unit(options.muscleTone, 'muscleTone'),
  };
}

// Compute pose- and load-driven normalized activations [0, 1] for all 8 muscle
// groups on left and right sides, deterministically from the skeleton pose.
export function sampleMuscleTension(skeleton, options = {}) {
  if (!skeleton?.bones?.length) throw new TypeError('Expected a Three.js Skeleton');
  const opts = typeof options === 'number' ? { load: options } : (options ?? {});
  const athleticism = opts.athleticism == null ? 0.5 : unit(opts.athleticism, 'athleticism');
  const bodyFat = opts.bodyFat == null ? 0.45 : unit(opts.bodyFat, 'bodyFat');
  const seated = Boolean(opts.seated);
  const index = boneIndexMap(skeleton);
  const worldPos = name => {
    const i = index.get(name);
    if (i === undefined) return null;
    skeleton.bones[i].updateWorldMatrix(true, false);
    return new Vector3().setFromMatrixPosition(skeleton.bones[i].matrixWorld);
  };
  const worldRot = name => {
    const i = index.get(name);
    if (i === undefined) return null;
    skeleton.bones[i].updateWorldMatrix(true, false);
    return rotationOf(skeleton.bones[i].matrixWorld);
  };

  // Visibility / definition scale: athletic builds show sharper contraction,
  // higher subcutaneous fat softens surface contour.
  const definitionScale = (0.65 + 0.7 * athleticism) * (1.12 - 0.55 * bodyFat);

  // Measure head yaw relative to chest for contralateral sternocleidomastoid activation.
  let headYawRad = 0;
  let headPitchRad = 0;
  const chestRot = worldRot('spine_03'), headRot = worldRot('head');
  const chestBind = bindMatrixOf(skeleton, index, 'spine_03');
  const headBind = bindMatrixOf(skeleton, index, 'head');
  if (chestRot && headRot && chestBind && headBind) {
    const dChest = chestRot.clone().multiply(rotationOf(chestBind).invert()).normalize();
    const dHead = headRot.clone().multiply(rotationOf(headBind).invert()).normalize();
    const relHead = dChest.clone().invert().multiply(dHead).normalize();
    const fwd = Z_AXIS.clone().applyQuaternion(relHead);
    headYawRad = Math.atan2(fwd.x, fwd.z);
    headPitchRad = Math.atan2(-fwd.y, Math.hypot(fwd.x, fwd.z));
  }

  const pelvis = worldPos('pelvis'), chest = worldPos('spine_03');
  const legWork = s => {
    const [hip, knee, ankle, ball] = ['thigh_', 'calf_', 'foot_', 'ball_'].map(name => worldPos(name + s));
    if (!hip || !knee || !ankle) return { kneeFlexDeg: 0, heelLift: 0, bent: 0, standing: 1 };
    const thigh = knee.clone().sub(hip), shin = ankle.clone().sub(knee), kneeFlexDeg = thigh.angleTo(shin) * RAD;
    // Nobody who lies stands on a leg, also not with the knees up.
    const upright = smoothstep(-shin.y / shin.length(), 0.2, 0.5) * (1 - smoothstep(thigh.y / thigh.length(), 0.4, 0.7));
    // A thigh that works is bent against the trunk too. That of a leg that swings hardly is.
    const trunk = pelvis && chest ? chest.clone().sub(pelvis) : Y_AXIS;
    const bent = smoothstep(180 - thigh.angleTo(trunk) * RAD, 30, 60);
    // On a chair the feet are farther before the hips than in the deepest squat.
    const ahead = Math.hypot(ankle.x - hip.x, ankle.z - hip.z) / (thigh.length() + shin.length());
    // How much steeper the foot stands on its ball than at rest. The leg that has left the floor bends its knee.
    let heelLift = 0;
    if (ball) {
      const steep = foot => Math.asin(clamp(-foot.y / foot.length(), -1, 1)) * RAD;
      const rest = bindPosOf(skeleton, index, 'ball_' + s).sub(bindPosOf(skeleton, index, 'foot_' + s));
      heelLift = smoothstep(steep(ball.sub(ankle)) - steep(rest), 5, 30) * (1 - smoothstep(kneeFlexDeg, 35, 55)) * upright;
    }
    return { kneeFlexDeg, heelLift, bent, standing: upright * (1 - bent * smoothstep(ahead, 0.38, 0.46)) };
  };

  const out = { scale: definitionScale, left: {}, right: {} };
  for (const [s, sign, sideName] of SIDES) {
    const load = readSideValue(opts.load, sideName, 0);
    const grip = readSideValue(opts.grip ?? opts.gripForce, sideName, load * 0.65);
    const heelRaiseInput = readSideValue(opts.heelRaise, sideName, 0);
    const carry = readSideValue(opts.carry, sideName, load * 0.5);
    const push = readSideValue(opts.push, sideName, 0);

    const shoulder = worldPos('upperarm_' + s);
    const elbow = worldPos('lowerarm_' + s);
    const wrist = worldPos('hand_' + s);

    // Elbow flexion angle (0 straight .. ~145 deg flexed).
    let elbowFlexDeg = 0;
    let armRaiseDeg = 0;
    let supination = 0;
    if (shoulder && elbow && wrist) {
      const upperDir = elbow.clone().sub(shoulder).normalize();
      const foreDir = wrist.clone().sub(elbow).normalize();
      elbowFlexDeg = upperDir.angleTo(foreDir) * RAD;
      armRaiseDeg = Math.acos(clamp(-upperDir.y, -1, 1)) * RAD;
      try {
        const twist = measureForearmTwist(skeleton, s);
        // Supination turns palm up (sign * total > 0 for supination cue, bounded).
        supination = smoothstep(Math.abs(twist.degrees), 15, 75);
      } catch { /* ignore if partial rig */ }
    }

    // What the leg carries, from its pose alone.
    const { kneeFlexDeg, heelLift, bent, standing } = legWork(s);
    const standingLegLoad = seated ? 0 : standing;

    // 1. Biceps: activates with elbow flexion + load + slight supination synergy.
    const flexFactor = smoothstep(elbowFlexDeg, 18, 95) * (1 - 0.15 * smoothstep(elbowFlexDeg, 130, 150));
    const autoBiceps = clamp(flexFactor * (0.22 + 0.78 * load) + 0.15 * supination * load, 0, 1);

    // 2. Triceps: activates under extension/push load or bracing when elbow is straighter/mid-bent.
    const extFactor = 1 - smoothstep(elbowFlexDeg, 45, 115);
    const autoTriceps = clamp(push * (0.45 + 0.55 * extFactor) + load * 0.42 * extFactor, 0, 1);

    // 3. Forearm flexors / brachioradialis: grip force + carrying + elbow flexion load.
    const autoForearm = clamp(0.75 * grip + 0.35 * load * smoothstep(elbowFlexDeg, 15, 85), 0, 1);

    // 4. Deltoid: arm elevation against gravity (20..100 deg) scaled by load + carrying.
    const raiseFactor = smoothstep(armRaiseDeg, 18, 88);
    const autoDeltoid = clamp(raiseFactor * (0.32 + 0.68 * load) + 0.35 * carry, 0, 1);

    // 5. Upper trapezius: overhead elevation (>55 deg) or heavy carrying/shrug.
    const highRaise = smoothstep(armRaiseDeg, 52, 125);
    const autoTrapezius = clamp(0.55 * highRaise * (0.3 + 0.7 * load) + 0.65 * carry, 0, 1);

    // 6. Neck sternocleidomastoid: contralateral head yaw + exertion/strain.
    // Turning head left (headYawRad > 0) tenses the RIGHT SCM (sign = -1).
    const contraYaw = smoothstep(-sign * headYawRad * RAD, 12, 58);
    const neckStrain = 0.25 * Math.max(load, carry) + 0.2 * smoothstep(headPitchRad * RAD, 12, 35);
    const autoNeck = clamp(0.8 * contraYaw + neckStrain, 0, 1);

    // 7. Quadriceps: standing/squat/stair knee flexion + load (attenuated when seated).
    // Under a load that the caller names, a bent knee is enough.
    const squatFactor = smoothstep(kneeFlexDeg, 14, 72) * standingLegLoad * lerp(bent, 1, load);
    const autoQuads = clamp(squatFactor * (0.45 + 0.55 * Math.max(load, 0.35)), 0, 1);

    // 8. Gastrocnemius (calf): heel off the floor + stair/load stance.
    const toeFactor = Math.max(heelRaiseInput, heelLift);
    const autoCalf = clamp(0.85 * toeFactor + 0.35 * squatFactor * (0.4 + 0.6 * load) + 0.22 * standingLegLoad * load, 0, 1);

    const auto = {
      biceps: autoBiceps,
      triceps: autoTriceps,
      forearm: autoForearm,
      deltoid: autoDeltoid,
      trapezius: autoTrapezius,
      neck: autoNeck,
      quadriceps: autoQuads,
      gastrocnemius: autoCalf,
    };

    const groupOut = {};
    for (const group of MUSCLE_GROUPS) {
      const override = opts[group];
      if (override != null) {
        groupOut[group] = readSideValue(override, sideName, auto[group]);
      } else {
        groupOut[group] = auto[group];
      }
    }
    out[sideName] = groupOut;
  }
  return out;
}

// Compute anatomically grounded seated soft-tissue compression parameters using
// sampleSoftTissue & compressSoftTissue from soft-tissue.mjs.
export function sampleSeatedCompression(skeleton, options = {}) {
  if (!skeleton?.bones?.length) throw new TypeError('Expected a Three.js Skeleton');
  const opts = typeof options === 'boolean' ? {} : (options ?? {});
  const bodyFat = opts.bodyFat == null ? 0.5 : unit(opts.bodyFat, 'bodyFat');
  const muscleTone = opts.muscleTone == null ? 0.5 : unit(opts.muscleTone, 'muscleTone');
  const strength = opts.strength == null ? 1 : unit(opts.strength, 'strength');
  const pressure = opts.pressure == null ? 14 : finite(opts.pressure, 'pressure');
  if (pressure < 0) throw new RangeError('Expected nonnegative seating pressure in kPa');

  const hipSample = sampleSoftTissue('hip', { t: 0.5, angle: Math.PI, bodyFat, muscleTone });
  const thighSample = sampleSoftTissue('thigh', { t: 0.45, angle: Math.PI, bodyFat, muscleTone });
  const hipComp = compressSoftTissue(hipSample, pressure);
  const thighComp = compressSoftTissue(thighSample, 0.65 * pressure);

  // Convert mm to metres and clamp to anatomically gentle bounds.
  const scale = skeleton.bones[0]?.matrixWorld ? new Vector3().setFromMatrixScale(skeleton.bones[0].matrixWorld).x || 1 : 1;
  const naturalDepth = clamp((0.55 * hipComp.indentation + 0.45 * thighComp.indentation) * 0.001, 0.006, 0.024) * scale;
  const depth = opts.depth == null ? naturalDepth * strength : clamp(finite(opts.depth, 'depth'), 0, 0.035) * strength;
  const spreadRatio = opts.lateralSpread == null ? lerp(0.42, 0.58, bodyFat) : clamp(finite(opts.lateralSpread, 'lateralSpread'), 0, 1);

  return {
    depth,
    hipIndentationMm: hipComp.indentation * strength,
    thighIndentationMm: thighComp.indentation * strength,
    spreadRatio,
    contactBand: Math.max(0.042 * scale, 2.4 * depth),
    maxLateralSpread: Math.min(0.018 * scale, depth * spreadRatio * 1.15),
    surfaceY: opts.surfaceY == null ? null : finite(opts.surfaceY, 'surfaceY'),
    seatFrontZ: opts.seatFrontZ == null ? null : finite(opts.seatFrontZ, 'seatFrontZ'),
    seatBackZ: opts.seatBackZ == null ? null : finite(opts.seatBackZ, 'seatBackZ'),
    backrest: opts.backrest ?? null,
    strength,
  };
}

// --- Geometry analysis & runtime mesh driver ---

function copyAttr(source, old) {
  const size = source.count * source.itemSize;
  const target = old && old !== source && old.array instanceof Float32Array && old.array.length === size
    ? old : new Float32BufferAttribute(new Float32Array(size), source.itemSize);
  if (source.array instanceof Float32Array && !source.normalized && !source.isInterleavedBufferAttribute) {
    target.array.set(source.array);
  } else {
    for (let i = 0; i < source.count; i++) {
      for (let k = 0; k < source.itemSize; k++) target.array[i * source.itemSize + k] = source.getComponent(i, k);
    }
  }
  return target;
}

function baseInfluence(geometry, weights, channel) {
  if (geometry.morphTargetsRelative || !geometry.morphAttributes[channel]?.length) return 1;
  return 1 - weights.reduce((sum, w) => sum + w, 0);
}

// Build bind-pose anatomical segment frames for muscle bellies, forearm twist, and seated compression.
function buildAnatomy(skeleton) {
  const index = boneIndexMap(skeleton);
  const at = name => bindPosOf(skeleton, index, name);
  const pelvis = at('pelvis');
  const spine2 = at('spine_02') ?? pelvis;
  const spine3 = at('spine_03') ?? spine2;
  const neck = at('neck_01');
  const head = at('head');
  const torsoLen = neck && pelvis ? neck.distanceTo(pelvis) : 0.55;

  const projectPerp = (vec, axis, fallback = X_AXIS) => {
    const out = vec.clone().addScaledVector(axis, -vec.dot(axis));
    return out.lengthSq() > 1e-8 ? out.normalize() : fallback.clone().addScaledVector(axis, -fallback.dot(axis)).normalize();
  };

  const limbs = { l: {}, r: {} };
  for (const [s, sign] of SIDES) {
    const upper = at('upperarm_' + s);
    const lower = at('lowerarm_' + s);
    const hand = at('hand_' + s);
    const clavicle = at('clavicle_' + s);
    const scapula = at('scapula_' + s);
    const thigh = at('thigh_' + s);
    const calf = at('calf_' + s);
    const foot = at('foot_' + s);
    const index01 = at('index_01_' + s);
    const pinky01 = at('pinky_01_' + s);

    if (upper && lower) {
      const vec = lower.clone().sub(upper);
      const len = vec.length();
      const along = vec.clone().divideScalar(len || 1);
      const anterior = projectPerp(Z_AXIS, along, Y_AXIS);
      const lateral = new Vector3().crossVectors(anterior, along).multiplyScalar(sign).normalize();
      limbs[s].upperArm = { start: upper, end: lower, len, along, anterior, lateral, bone: index.get('upperarm_' + s) };
    }
    if (lower && hand) {
      const vec = hand.clone().sub(lower);
      const len = vec.length();
      const along = vec.clone().divideScalar(len || 1);
      let radial;
      if (index01 && pinky01) {
        radial = projectPerp(index01.clone().sub(pinky01), along, X_AXIS);
      } else {
        radial = projectPerp(X_AXIS.clone().multiplyScalar(sign), along, Y_AXIS);
      }
      const upperHint = upper ? upper.clone().sub(lower) : Z_AXIS;
      let anterior = new Vector3().crossVectors(along, radial).multiplyScalar(sign).normalize();
      if (anterior.dot(upperHint) < 0) anterior.negate();
      radial = new Vector3().crossVectors(anterior, along).multiplyScalar(sign).normalize();
      limbs[s].forearm = { start: lower, end: hand, len, along, anterior, lateral: radial, bone: index.get('lowerarm_' + s) };
    }
    if (neck && scapula) {
      const start = neck.clone().lerp(spine3 ?? neck, 0.25);
      const end = scapula.clone();
      const vec = end.clone().sub(start);
      const len = vec.length();
      const along = vec.clone().divideScalar(len || 1);
      const up = projectPerp(Y_AXIS, along, Z_AXIS);
      const back = projectPerp(Z_AXIS.clone().negate(), along, X_AXIS);
      limbs[s].trapezius = { start, end, len, along, up, back, bone: index.get('spine_03') ?? index.get('clavicle_' + s) };
    }
    if (neck && head && clavicle) {
      const neckLen = head.distanceTo(neck) || 0.1;
      const mastoid = head.clone().add(new Vector3(sign * 0.52 * neckLen, -0.05 * neckLen, -0.18 * neckLen));
      const sternal = clavicle.clone().add(new Vector3(-sign * 0.1 * neckLen, -0.08 * neckLen, 0.25 * neckLen));
      const vec = sternal.clone().sub(mastoid);
      const len = vec.length();
      const along = vec.clone().divideScalar(len || 1);
      const out = projectPerp(new Vector3(sign * 0.7, 0, 0.72), along, Z_AXIS);
      limbs[s].neck = { start: mastoid, end: sternal, len, along, out, bone: index.get('neck_01') };
    }
    if (thigh && calf) {
      const vec = calf.clone().sub(thigh);
      const len = vec.length();
      const along = vec.clone().divideScalar(len || 1);
      const anterior = projectPerp(Z_AXIS, along, X_AXIS);
      const lateral = new Vector3().crossVectors(anterior, along).multiplyScalar(sign).normalize();
      limbs[s].thigh = { start: thigh, end: calf, len, along, anterior, lateral, bone: index.get('thigh_' + s) };
    }
    if (calf && foot) {
      const vec = foot.clone().sub(calf);
      const len = vec.length();
      const along = vec.clone().divideScalar(len || 1);
      const anterior = projectPerp(Z_AXIS, along, X_AXIS);
      const lateral = new Vector3().crossVectors(anterior, along).multiplyScalar(sign).normalize();
      limbs[s].calf = { start: calf, end: foot, len, along, anterior, lateral, bone: index.get('calf_' + s) };
    }
  }

  // Bone classification tables for fast vertex tagging.
  const boneCount = skeleton.bones.length;
  const boneRole = {
    forearmSide: new Int8Array(boneCount).fill(-1), // 0 = l, 1 = r
    forearmKind: new Uint8Array(boneCount), // 1=lower, 2=hand/digit, 3=half/fold, 4=twist01, 5=twist02
    upperArmSide: new Int8Array(boneCount).fill(-1),
    shoulderSide: new Int8Array(boneCount).fill(-1),
    neck: new Uint8Array(boneCount),
    thighSide: new Int8Array(boneCount).fill(-1),
    calfSide: new Int8Array(boneCount).fill(-1),
    seat: new Uint8Array(boneCount),
    back: new Uint8Array(boneCount),
  };

  skeleton.bones.forEach(({ name }, i) => {
    const s = name.endsWith('_l') ? 0 : name.endsWith('_r') ? 1 : -1;
    if (/^lowerarm_[lr]$/.test(name)) {
      boneRole.forearmSide[i] = s;
      boneRole.forearmKind[i] = 1;
    } else if (/^(?:hand|(?:thumb|index|middle|ring|pinky)_.*)_[lr]$/.test(name)) {
      boneRole.forearmSide[i] = s;
      boneRole.forearmKind[i] = 2;
    } else if (/^lowerarm_half_[lr]$/.test(name)) {
      boneRole.forearmSide[i] = s;
      boneRole.forearmKind[i] = 3;
    } else if (/^lowerarm_fold_[lr]$/.test(name)) {
      boneRole.forearmSide[i] = s;
      boneRole.forearmKind[i] = 6;
    } else if (/^lowerarm_twist_01_[lr]$/.test(name)) {
      boneRole.forearmSide[i] = s;
      boneRole.forearmKind[i] = 4;
    } else if (/^lowerarm_twist_02_[lr]$/.test(name)) {
      boneRole.forearmSide[i] = s;
      boneRole.forearmKind[i] = 5;
    }
    if (/^upperarm(?:_half|_twist_0[12]|_fold)?_[lr]$/.test(name)) {
      boneRole.upperArmSide[i] = s;
    }
    if (/^(?:clavicle|scapula|upperarm_half|upperarm_twist_01|upperarm)_[lr]$/.test(name)) {
      boneRole.shoulderSide[i] = s;
    }
    if (/^(?:neck_01|head|spine_03|clavicle_[lr])$/.test(name)) {
      boneRole.neck[i] = 1;
    }
    if (/^thigh(?:_half)?_[lr]$/.test(name)) {
      boneRole.thighSide[i] = s;
      boneRole.seat[i] = 1;
    }
    if (name === 'pelvis') {
      boneRole.seat[i] = 1;
    }
    if (/^calf(?:_half)?_[lr]$/.test(name)) {
      boneRole.calfSide[i] = s;
    }
    if (/^(?:spine_0[23]|scapula_[lr])$/.test(name)) {
      boneRole.back[i] = 1;
    }
  });

  return { index, pelvis, spine2, spine3, neck, head, torsoLen, limbs, boneRole };
}

function isTargetMesh(mesh, skeleton) {
  if (!mesh?.isSkinnedMesh || mesh.skeleton !== skeleton) return false;
  const attrs = mesh.geometry?.attributes;
  if (!attrs?.position || !attrs.normal || !attrs.skinIndex || !attrs.skinWeight) return false;
  const name = mesh.material?.name ?? '';
  if (name === 'Human_skin') return true;
  if (/^Garment_(?:top|bottom|outerwear|dress|legwear|underwear|swimwear|activewear|suit)/.test(name)) return true;
  return false;
}

// Precompute sparse bind-pose anatomical weights for one skinned mesh.
function analyzeMesh(mesh, anatomy) {
  const { geometry, bindMatrix } = mesh;
  const { position, normal, skinIndex, skinWeight } = geometry.attributes;
  const { limbs, boneRole, pelvis, spine3, torsoLen } = anatomy;
  const isCloth = mesh.material?.name !== 'Human_skin';
  const count = position.count;
  const p = new Vector3(), rel = new Vector3(), radVec = new Vector3();

  // Compact arrays of affected vertices per feature.
  const forearmVerts = [[], []]; // [left, right] -> { i, t, wFore }
  const muscleVerts = []; // { i, sideIdx, groupIdx, outW, latW, dirX, dirY, dirZ, latX, latY, latZ }
  const seatVerts = []; // { i, weight, sideSign }
  const backVerts = []; // { i, weight }

  const groupIdx = Object.fromEntries(MUSCLE_GROUPS.map((g, k) => [g, k]));
  const addMuscle = (i, sideIdx, group, outW, dir, latW = 0, latDir = null) => {
    if (Math.abs(outW) < 1e-4 && Math.abs(latW) < 1e-4) return;
    muscleVerts.push({
      i, sideIdx, groupIdx: groupIdx[group], outW, latW,
      dx: dir.x, dy: dir.y, dz: dir.z,
      lx: latDir ? latDir.x : 0, ly: latDir ? latDir.y : 0, lz: latDir ? latDir.z : 0,
    });
  };

  for (let i = 0; i < count; i++) {
    // Bind-pose position after identity morphs, before skinning.
    unposed(mesh, i, p).applyMatrix4(bindMatrix);

    let wForeL = 0, wForeR = 0, wLowerL = 0, wLowerR = 0, wUpperL = 0, wUpperR = 0, wShoulderL = 0, wShoulderR = 0;
    let wNeck = 0, wThighL = 0, wThighR = 0, wCalfL = 0, wCalfR = 0, wSeat = 0, wBack = 0;

    for (let k = 0; k < 4; k++) {
      const b = skinIndex.getComponent(i, k);
      const w = skinWeight.getComponent(i, k);
      if (!w) continue;
      if (boneRole.forearmSide[b] === 0) {
        wForeL += w;
        if (boneRole.forearmKind[b] !== 2) wLowerL += w;
      } else if (boneRole.forearmSide[b] === 1) {
        wForeR += w;
        if (boneRole.forearmKind[b] !== 2) wLowerR += w;
      }
      if (boneRole.upperArmSide[b] === 0) wUpperL += w;
      else if (boneRole.upperArmSide[b] === 1) wUpperR += w;
      if (boneRole.shoulderSide[b] === 0) wShoulderL += w;
      else if (boneRole.shoulderSide[b] === 1) wShoulderR += w;
      if (boneRole.neck[b]) wNeck += w;
      if (boneRole.thighSide[b] === 0) wThighL += w;
      else if (boneRole.thighSide[b] === 1) wThighR += w;
      if (boneRole.calfSide[b] === 0) wCalfL += w;
      else if (boneRole.calfSide[b] === 1) wCalfR += w;
      if (boneRole.seat[b]) wSeat += w;
      if (boneRole.back[b]) wBack += w;
    }

    // 1. Forearm twist vertices (elbow -> wrist, extending across the entire
    //    lowerarm-to-hand blend zone so no cutoff ridge can form at the wrist crease)
    for (const [sideIdx, [s]] of SIDES.entries()) {
      const wFore = sideIdx === 0 ? wForeL : wForeR;
      const wLower = sideIdx === 0 ? wLowerL : wLowerR;
      const seg = limbs[s].forearm;
      if ((wLower > 0.001 || wFore > 0.05) && seg) {
        rel.subVectors(p, seg.start);
        const t = rel.dot(seg.along) / seg.len;
        radVec.copy(rel).addScaledVector(seg.along, -t * seg.len);
        const r = radVec.length();
        // Exclude loose outerwear far from the forearm; include skin + fitted sleeves.
        const maxR = isCloth ? 0.145 : 0.13;
        if (t >= -0.15 && t <= 1.25 && r < maxR && (wLower > 0.001 || t <= 1 + WRIST_BEND)) {
          const clothMask = isCloth ? 1 - smoothstep(r, 0.085, 0.14) : 1;
          if (clothMask > 0.01) forearmVerts[sideIdx].push({ i, t, mask: clothMask });
        }
      }
    }

    // 2. Muscle bellies (arm, shoulder, neck, leg)
    for (const [sideIdx, [s, sign]] of SIDES.entries()) {
      // Biceps & Triceps (upper arm)
      const wUpper = sideIdx === 0 ? wUpperL : wUpperR;
      const uSeg = limbs[s].upperArm;
      if (wUpper > 0.25 && uSeg) {
        rel.subVectors(p, uSeg.start);
        const t = rel.dot(uSeg.along) / uSeg.len;
        radVec.copy(rel).addScaledVector(uSeg.along, -t * uSeg.len);
        const r = radVec.length();
        const maxR = isCloth ? 0.135 : 0.115;
        if (t > 0.08 && t < 0.92 && r > 0.015 && r < maxR) {
          const clothAtten = isCloth ? 0.95 * (1 - smoothstep(r, 0.085, 0.135)) : 1;
          const ant = radVec.dot(uSeg.anterior) / r;
          const lat = radVec.dot(uSeg.lateral) / r;
          const radDir = radVec.clone().divideScalar(r);
          // Biceps brachii: anterior mid-belly peaking near t = 0.50, slight medial/lateral narrowing.
          const biAlong = gaussian((t - 0.50) / 0.22) * smoothstep(t, 0.16, 0.30) * (1 - smoothstep(t, 0.72, 0.88));
          const biFace = smoothstep(ant, -0.05, 0.55) * gaussian(lat / 0.78);
          const biOut = wUpper * clothAtten * biAlong * biFace;
          // Subtle lateral draw-in for volume preservation on the medial/lateral flanks of biceps.
          const biLat = -0.22 * wUpper * clothAtten * biAlong * Math.abs(lat) * smoothstep(ant, -0.35, 0.25) * (1 - smoothstep(ant, 0.55, 0.9));
          addMuscle(i, sideIdx, 'biceps', biOut + biLat, radDir);

          // Triceps brachii: posterior horseshoe (long head medial-posterior, lateral head lateral-posterior).
          const triAlong = gaussian((t - 0.44) / 0.24) * smoothstep(t, 0.14, 0.26) * (1 - smoothstep(t, 0.68, 0.84));
          const triPost = smoothstep(-ant, 0.05, 0.60);
          const triLateralHead = gaussian((t - 0.38) / 0.18) * smoothstep(lat, 0.15, 0.65) * smoothstep(-ant, -0.15, 0.35);
          const triOut = wUpper * clothAtten * Math.min(1, triAlong * triPost + 0.65 * triLateralHead);
          addMuscle(i, sideIdx, 'triceps', triOut, radDir);
        }
      }

      // Forearm flexors & brachioradialis (proximal-mid forearm; zero wrist ballooning)
      const wFore = sideIdx === 0 ? wForeL : wForeR;
      const fSeg = limbs[s].forearm;
      if (wFore > 0.3 && fSeg) {
        rel.subVectors(p, fSeg.start);
        const t = rel.dot(fSeg.along) / fSeg.len;
        radVec.copy(rel).addScaledVector(fSeg.along, -t * fSeg.len);
        const r = radVec.length();
        const maxR = isCloth ? 0.105 : 0.095;
        if (t > 0.04 && t < 0.72 && r > 0.012 && r < maxR) {
          const clothAtten = isCloth ? 0.92 * (1 - smoothstep(r, 0.065, 0.105)) : 1;
          const ant = radVec.dot(fSeg.anterior) / r;
          const lat = radVec.dot(fSeg.lateral) / r;
          const radDir = radVec.clone().divideScalar(r);
          // Flexor belly on proximal anterior-medial side + brachioradialis on proximal radial side.
          const alongEnv = gaussian((t - 0.28) / 0.20) * smoothstep(t, 0.05, 0.15) * (1 - smoothstep(t, 0.50, 0.70));
          const flexor = smoothstep(ant, -0.1, 0.5) * 0.85;
          const brachio = smoothstep(lat, 0.1, 0.7) * smoothstep(ant, -0.3, 0.4) * 0.95;
          const fOut = wFore * clothAtten * alongEnv * Math.min(1, Math.max(flexor, brachio));
          addMuscle(i, sideIdx, 'forearm', fOut, radDir);
        }
      }

      // Deltoid (shoulder cap: lateral, anterior, posterior heads, keeping bony acromion crisp)
      const wShoulder = sideIdx === 0 ? wShoulderL : wShoulderR;
      if (wShoulder > 0.25 && uSeg) {
        rel.subVectors(p, uSeg.start);
        const t = rel.dot(uSeg.along) / uSeg.len;
        radVec.copy(rel).addScaledVector(uSeg.along, -t * uSeg.len);
        const r = radVec.length();
        const maxR = isCloth ? 0.145 : 0.125;
        if (t > -0.16 && t < 0.38 && r > 0.02 && r < maxR) {
          const clothAtten = isCloth ? 0.9 * (1 - smoothstep(r, 0.095, 0.145)) : 1;
          const lat = radVec.dot(uSeg.lateral) / r;
          const ant = radVec.dot(uSeg.anterior) / r;
          const radDir = radVec.clone().divideScalar(r);
          // Taper down cleanly toward deltoid tuberosity (t ~ 0.32) and stay off armpit (lat < 0).
          const alongEnv = gaussian((t - 0.08) / 0.15) * smoothstep(t, -0.15, -0.02) * (1 - smoothstep(t, 0.22, 0.37));
          const capMask = smoothstep(lat, -0.05, 0.45);
          // Mild dip right over bony acromion tip at superior-proximal corner.
          const acromion = gaussian((t + 0.09) / 0.06) * smoothstep(lat, 0.65, 0.95) * (1 - Math.abs(ant));
          const dOut = wShoulder * clothAtten * alongEnv * capMask * (1 - 0.55 * acromion);
          addMuscle(i, sideIdx, 'deltoid', dOut, radDir);
        }
      }

      // Upper trapezius (neck-to-shoulder ridge)
      const tSeg = limbs[s].trapezius;
      if (tSeg && (wShoulder > 0.15 || wNeck > 0.15)) {
        rel.subVectors(p, tSeg.start);
        const t = rel.dot(tSeg.along) / tSeg.len;
        radVec.copy(rel).addScaledVector(tSeg.along, -t * tSeg.len);
        const upComp = radVec.dot(tSeg.up);
        const backComp = radVec.dot(tSeg.back);
        const r = radVec.length();
        if (t > 0.12 && t < 0.88 && r < 0.11 && upComp > 0.01) {
          const clothAtten = isCloth ? 0.85 * (1 - smoothstep(r, 0.075, 0.11)) : 1;
          const alongEnv = gaussian((t - 0.48) / 0.24) * smoothstep(t, 0.14, 0.28) * (1 - smoothstep(t, 0.72, 0.88));
          const ridgeMask = smoothstep(upComp / (r || 1), 0.25, 0.75) * smoothstep(backComp / (r || 1), -0.35, 0.35);
          const dir = tSeg.up.clone().multiplyScalar(0.82).addScaledVector(tSeg.back, 0.57).normalize();
          addMuscle(i, sideIdx, 'trapezius', clothAtten * alongEnv * ridgeMask, dir);
        }
      }

      // Neck sternocleidomastoid (bare skin only: diagonal strap mastoid -> sternal notch)
      const nSeg = limbs[s].neck;
      if (!isCloth && wNeck > 0.35 && nSeg) {
        rel.subVectors(p, nSeg.start);
        const t = rel.dot(nSeg.along) / nSeg.len;
        if (t > 0.08 && t < 0.92 && sign * p.x > -0.005) {
          radVec.copy(rel).addScaledVector(nSeg.along, -t * nSeg.len);
          const dist = radVec.length();
          if (dist < 0.028) {
            const alongEnv = smoothstep(t, 0.08, 0.22) * (1 - smoothstep(t, 0.76, 0.92));
            const cord = gaussian(dist / 0.013);
            addMuscle(i, sideIdx, 'neck', wNeck * alongEnv * cord, nSeg.out);
          }
        }
      }

      // Quadriceps (anterior + anterolateral thigh + distal medial VMO teardrop, zero patella bulge)
      const wThigh = sideIdx === 0 ? wThighL : wThighR;
      const qSeg = limbs[s].thigh;
      if (wThigh > 0.3 && qSeg) {
        rel.subVectors(p, qSeg.start);
        const t = rel.dot(qSeg.along) / qSeg.len;
        radVec.copy(rel).addScaledVector(qSeg.along, -t * qSeg.len);
        const r = radVec.length();
        const maxR = isCloth ? 0.19 : 0.165;
        if (t > 0.14 && t < 0.88 && r > 0.025 && r < maxR) {
          const clothAtten = isCloth ? 0.88 * (1 - smoothstep(r, 0.125, 0.19)) : 1;
          const ant = radVec.dot(qSeg.anterior) / r;
          const lat = radVec.dot(qSeg.lateral) / r;
          const radDir = radVec.clone().divideScalar(r);
          // Rectus femoris (anterior mid-thigh) + vastus lateralis (outer mid-thigh) + VMO (distal inner thigh).
          const rectus = gaussian((t - 0.50) / 0.22) * smoothstep(ant, 0.15, 0.72) * gaussian(lat / 0.65);
          const vastusLat = gaussian((t - 0.54) / 0.22) * smoothstep(lat, 0.20, 0.78) * smoothstep(ant, -0.15, 0.50) * 0.85;
          const vmo = gaussian((t - 0.74) / 0.11) * smoothstep(-lat, 0.15, 0.68) * smoothstep(ant, 0.05, 0.65) * 0.75;
          const kneeGuard = 1 - smoothstep(t, 0.80, 0.90);
          const qOut = wThigh * clothAtten * kneeGuard * smoothstep(t, 0.14, 0.25) * Math.min(1, rectus + vastusLat + vmo);
          addMuscle(i, sideIdx, 'quadriceps', qOut, radDir);
        }
      }

      // Gastrocnemius (twin-head posterior calf + taut Achilles narrowing distally)
      const wCalf = sideIdx === 0 ? wCalfL : wCalfR;
      const cSeg = limbs[s].calf;
      if (wCalf > 0.3 && cSeg) {
        rel.subVectors(p, cSeg.start);
        const t = rel.dot(cSeg.along) / cSeg.len;
        radVec.copy(rel).addScaledVector(cSeg.along, -t * cSeg.len);
        const r = radVec.length();
        const maxR = isCloth ? 0.14 : 0.115;
        if (t > 0.08 && t < 0.88 && r > 0.015 && r < maxR) {
          const clothAtten = isCloth ? 0.85 * (1 - smoothstep(r, 0.085, 0.14)) : 1;
          const ant = radVec.dot(cSeg.anterior) / r;
          const lat = radVec.dot(cSeg.lateral) / r;
          const radDir = radVec.clone().divideScalar(r);
          // Medial head sits slightly lower than lateral head; clear central sulcus feel.
          const postMask = smoothstep(-ant, 0.08, 0.62);
          const medialHead = gaussian((t - 0.37) / 0.16) * smoothstep(-lat, -0.05, 0.55) * postMask;
          const lateralHead = gaussian((t - 0.31) / 0.15) * smoothstep(lat, -0.05, 0.55) * postMask * 0.92;
          const calfOut = wCalf * clothAtten * smoothstep(t, 0.08, 0.18) * (1 - smoothstep(t, 0.54, 0.68)) * Math.min(1, medialHead + lateralHead);
          // Subtle lateral draw-in beside distal Achilles tendon so lower calf looks taut.
          const achilles = !isCloth ? -0.18 * wCalf * gaussian((t - 0.74) / 0.10) * smoothstep(Math.abs(lat), 0.35, 0.85) * smoothstep(-ant, 0.0, 0.55) : 0;
          addMuscle(i, sideIdx, 'gastrocnemius', calfOut + achilles, radDir);
        }
      }
    }

    // 3. Seated thigh/glute compression candidates
    if (wSeat > 0.25 && pelvis) {
      const sideSign = p.x >= 0 ? 1 : -1;
      seatVerts.push({ i, weight: smoothstep(wSeat, 0.25, 0.65), sideSign });
    }

    // 4. Upper-back backrest compression candidates
    if (wBack > 0.35 && spine3 && pelvis) {
      const relY = (p.y - pelvis.y) / (torsoLen || 0.55);
      if (relY > 0.32 && relY < 0.95 && p.z < spine3.z + 0.02) {
        backVerts.push({ i, weight: smoothstep(wBack, 0.35, 0.75) * smoothstep(relY, 0.32, 0.45) * (1 - smoothstep(relY, 0.82, 0.96)) });
      }
    }
  }

  // Collect triangle index & adjacency once for fast localized normal transport.
  const indexAttr = geometry.userData.fullIndex ?? geometry.index;
  const triangles = indexAttr ? indexAttr.array : Uint32Array.from({ length: count }, (_, i) => i);
  const activeSet = new Uint8Array(count);
  for (const list of forearmVerts) for (const v of list) activeSet[v.i] = 1;
  for (const v of muscleVerts) activeSet[v.i] = 1;
  for (const v of seatVerts) activeSet[v.i] = 1;
  for (const v of backVerts) activeSet[v.i] = 1;

  const activeTris = [];
  for (let f = 0; f < triangles.length; f += 3) {
    const a = triangles[f], b = triangles[f + 1], c = triangles[f + 2];
    if (activeSet[a] || activeSet[b] || activeSet[c]) activeTris.push(a, b, c);
  }

  // Points on both sides of a texture seam count as one, or the light would show the seam.
  const weld = Uint32Array.from({ length: count }, (_, i) => i), first = new Map();
  for (const i of new Set(activeTris)) {
    const key = [
      ...[position.getX(i), position.getY(i), position.getZ(i)].map(x => Math.round(1e6 * x)),
      ...[normal.getX(i), normal.getY(i), normal.getZ(i)].map(x => Math.round(1e3 * x)),
    ].join();
    if (!first.has(key)) first.set(key, i);
    weld[i] = first.get(key);
  }

  // Which way the surface of the forearm faces in the bind pose, before skinning.
  const inForearm = new Uint8Array(count), restFacing = new Float64Array(3 * count);
  for (const list of forearmVerts) for (const v of list) inForearm[weld[v.i]] = 1;
  const corner = [new Vector3(), new Vector3(), new Vector3()];
  for (let f = 0; f < activeTris.length; f += 3) {
    const ids = [0, 1, 2].map(k => weld[activeTris[f + k]]);
    if (!ids.some(i => inForearm[i])) continue;
    corner.forEach((c, k) => unposed(mesh, activeTris[f + k], c));
    const face = corner[1].sub(corner[0]).cross(corner[2].sub(corner[0]));
    for (const i of ids) for (let k = 0; k < 3; k++) restFacing[3 * i + k] += face.getComponent(k);
  }

  return {
    mesh,
    isCloth,
    count,
    weld,
    restFacing,
    forearmVerts,
    muscleVerts,
    seatVerts,
    backVerts,
    activeTris: Uint32Array.from(activeTris),
  };
}

// Compute exact Three.js bone skinning matrices in mesh-local and world space.
function buildBoneSkinMatrices(mesh) {
  const { skeleton, bindMatrix, bindMatrixInverse, matrixWorld } = mesh;
  const count = skeleton.bones.length;
  const worldMats = new Array(count);
  const localLin = new Array(count);
  const temp = new Matrix4();
  for (let i = 0; i < count; i++) {
    const w = temp.multiplyMatrices(skeleton.bones[i].matrixWorld, skeleton.boneInverses[i]);
    // Exact local skinning matrix applied to morphed geometry position by SkinnedMesh.
    const loc = new Matrix4().copy(bindMatrixInverse).multiply(w).multiply(bindMatrix);
    localLin[i] = new Matrix3().setFromMatrix4(loc).elements;
    // Exact world matrix mapping morphed geometry position directly to posed world space.
    worldMats[i] = new Matrix4().multiplyMatrices(matrixWorld, loc);
  }
  return { worldMats, localLin };
}

function skinLinearAt(skinIndex, skinWeight, localLin, i, outMatrix) {
  const e = outMatrix.elements;
  e.fill(0);
  for (let k = 0; k < 4; k++) {
    const w = skinWeight.getComponent(i, k);
    if (!w) continue;
    const b = localLin[skinIndex.getComponent(i, k)];
    for (let m = 0; m < 9; m++) e[m] += b[m] * w;
  }
  return outMatrix;
}

// Rotate point `q` around ray (origin, unitAxis) by `angle` radians in place.
const _rotQ = new Quaternion();
const _rotV = new Vector3();
function rotateAroundAxis(point, origin, unitAxis, angle) {
  if (Math.abs(angle) < 1e-7) return point;
  _rotQ.setFromAxisAngle(unitAxis, angle);
  _rotV.subVectors(point, origin).applyQuaternion(_rotQ);
  return point.copy(origin).add(_rotV);
}

// Smooth C^1 volume-preserving height flattening onto plane h = 0 (strictly >= 0 everywhere!).
function flattenHeight(h, softness, band) {
  if (h >= band) return h;
  // f(h) = 0.5 * (-h + sqrt(h^2 + k^2)) guarantees h + f(h) > 0 strictly for every real h.
  const lift = 0.5 * (-h + Math.sqrt(h * h + softness * softness));
  const env = 1 - smoothstep(h, 0.015, band);
  return Math.max(0, h + lift * env);
}

function followSource(geometry, source) {
  const nested = baseGeometry(source) !== source;
  const channels = ['position', 'normal'].filter(name =>
    source.attributes[name] && geometry.attributes[name] !== source.attributes[name]);
  const layers = channels.map(name => {
    const target = geometry.attributes[name], size = target.itemSize;
    let delta, rest;
    function read() {
      const current = source.attributes[name];
      rest ??= new Float32Array(target.count * size);
      for (let i = 0; i < current.count; i++) {
        for (let k = 0; k < size; k++) rest[i * size + k] = current.getComponent(i, k);
      }
    }
    if (nested) {
      read();
      delta = Float32Array.from(rest, (value, n) => target.getComponent(Math.floor(n / size), n % size) - value);
    }
    return active => {
      read();
      for (let i = 0; i < target.count; i++) for (let k = 0; k < size; k++) {
        const n = i * size + k;
        target.setComponent(i, k, rest[n] + (active ? delta?.[n] ?? 0 : 0));
      }
      upload(target);
    };
  });
  return active => { for (const lay of layers) lay(active); };
}

// Create the runtime muscle-tension, forearm-twist, and seated-compression driver
// for an adult figure. Rejects minors, unknown figures, and disposed figures.
export function createMuscleTissue(figure, options = {}) {
  if (!isAdult(figure) || !knownFigure(figure) || !figure?.skeleton || figure.disposed) {
    throw new RangeError('Muscle and soft-tissue deformation needs an adult figure');
  }
  const defaults = inferBuildParams(figure, options);
  const { skeleton } = figure;
  const anatomy = buildAnatomy(skeleton);
  const meshSet = new Set();
  for (const level of figure.lod ?? []) {
    for (const mesh of level) {
      if (isTargetMesh(mesh, skeleton)) meshSet.add(mesh);
    }
  }
  const analyzed = [...meshSet].map(mesh => analyzeMesh(mesh, anatomy));
  const cache = new Map();
  const active = [];
  let disposed = false;

  function clear() {
    const worn = active.length > 0;
    for (const { mesh, geometry, box, sphere, culling, prevUpdate } of active.splice(0)) {
      if (prevUpdate) mesh.updateMatrixWorld = prevUpdate;
      unmountGeometry(geometry);
      mesh.frustumCulled = culling;
      if (mesh.isSkinnedMesh) {
        mesh.boundingBox = box;
        mesh.boundingSphere = sphere;
      }
    }
    // A blink or a word since then was drawn on the layer that just came off.
    if (worn && !figure.disposed) faces.get(figure)?.();
  }

  function apply(state = {}) {
    if (disposed || figure.disposed) throw new Error('Muscle tissue driver has been disposed');
    if (state === null || typeof state !== 'object') throw new TypeError('Expected a state object');
    clear();
    figure.root.updateMatrixWorld(true);

    // 1. Forearm twist measurement (enabled by default; pass forearmTwist: false to disable)
    const twistOpt = state.forearmTwist;
    const twistEnabled = twistOpt !== false;
    const twistSides = typeof twistOpt === 'object' && Array.isArray(twistOpt.sides) ? twistOpt.sides : ['left', 'right'];
    const twistData = twistEnabled ? distributeForearmTwist(skeleton, { sides: twistSides }) : null;
    const twistActive = twistEnabled && twistData && Object.values(twistData).some(isTurned);

    // 2. Muscle tension activations
    const muscleOpt = state.muscleTension;
    const muscleEnabled = Boolean(muscleOpt);
    const muscleData = muscleEnabled
      ? sampleMuscleTension(skeleton, {
          ...defaults,
          seated: Boolean(state.seat),
          ...(typeof muscleOpt === 'number' ? { load: muscleOpt } : muscleOpt),
        })
      : null;

    // 3. Seated / backrest soft-tissue compression
    const seatOpt = state.seat;
    const seatEnabled = Boolean(seatOpt);
    let seatData = null;
    let seatFrame = null;
    if (seatEnabled) {
      seatData = sampleSeatedCompression(skeleton, {
        bodyFat: defaults.bodyFat,
        muscleTone: defaults.muscleTone,
        ...(typeof seatOpt === 'object' ? seatOpt : {}),
      });
      // Build horizontal seated frame from posed pelvis + thighs + knees (yaw-independent!).
      const pelvisW = new Vector3().setFromMatrixPosition(figure.bones.pelvis.matrixWorld);
      const hipL = new Vector3().setFromMatrixPosition(figure.bones.thigh_l.matrixWorld);
      const hipR = new Vector3().setFromMatrixPosition(figure.bones.thigh_r.matrixWorld);
      const kneeL = new Vector3().setFromMatrixPosition(figure.bones.calf_l.matrixWorld);
      const kneeR = new Vector3().setFromMatrixPosition(figure.bones.calf_r.matrixWorld);
      const hipMid = hipL.clone().lerp(hipR, 0.5);
      const kneeMid = kneeL.clone().lerp(kneeR, 0.5);

      const thighLDir = kneeL.clone().sub(hipL).normalize();
      const thighRDir = kneeR.clone().sub(hipR).normalize();
      const hipFlexL = Math.acos(clamp(-thighLDir.y, -1, 1)) * RAD;
      const hipFlexR = Math.acos(clamp(-thighRDir.y, -1, 1)) * RAD;
      const seatedShare = smoothstep(Math.min(hipFlexL, hipFlexR), 35, 62);

      const fwd = kneeMid.clone().sub(hipMid).setY(0);
      if (fwd.lengthSq() < 1e-6) {
        fwd.copy(Z_AXIS).applyQuaternion(rotationOf(figure.bones.pelvis.matrixWorld)).setY(0);
      }
      fwd.normalize();
      const leftAxis = new Vector3().crossVectors(Y_AXIS, fwd).normalize();
      const thighLen = 0.5 * (hipL.distanceTo(kneeL) + hipR.distanceTo(kneeR));
      const hipZ = hipMid.dot(fwd);
      const kneeZ = Math.min(kneeL.dot(fwd), kneeR.dot(fwd));
      const frontLimit = seatData.seatFrontZ ?? (kneeZ - 0.14 * thighLen);
      const backLimit = seatData.seatBackZ ?? (hipZ - 0.42 * thighLen);
      const hipLX = hipL.dot(leftAxis), hipRX = hipR.dot(leftAxis);
      const hipMidX = hipMid.dot(leftAxis);

      seatFrame = {
        pelvisW, hipMid, hipL, hipR, kneeL, kneeR, fwd, leftAxis,
        hipY: hipMid.y, hipZ, kneeZ, frontLimit, backLimit, thighLen,
        hipLX, hipRX, hipMidX, seatedShare,
      };
    }

    if (!twistActive && !muscleEnabled && !seatEnabled) {
      return { forearmTwist: twistData, muscleTension: muscleData, seat: seatData, meshesUpdated: 0 };
    }

    // If seat surfaceY wasn't specified explicitly, measure lowest seated vertex across meshes first.
    let seatSurfaceY = seatData?.surfaceY ?? null;
    let lowestSeatVertexY = Infinity;
    if (seatEnabled && seatFrame && seatFrame.seatedShare > 0.01) {
      const p = new Vector3();
      for (const entry of analyzed) {
        const { mesh, seatVerts } = entry;
        if (!seatVerts.length) continue;
        mesh.updateMatrixWorld(true);
        for (const { i, weight } of seatVerts) {
          if (weight < 0.5) continue;
          mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
          const z = p.dot(seatFrame.fwd);
          if (z <= seatFrame.frontLimit && p.y < seatFrame.hipY) {
            if (p.y < lowestSeatVertexY) lowestSeatVertexY = p.y;
          }
        }
      }
      if (seatSurfaceY == null && Number.isFinite(lowestSeatVertexY)) {
        seatSurfaceY = lowestSeatVertexY;
        seatData.surfaceY = seatSurfaceY;
      }
    }

    // Shared scratch vectors/matrices for per-mesh deformation.
    const vBind = new Vector3(), vPosed = new Vector3(), vTarget = new Vector3(), qBone = new Vector3();
    const vDir = new Vector3(), vDelta = new Vector3(), vOrig = new Vector3();
    const vA = new Vector3(), vB = new Vector3(), vC = new Vector3();
    const vNormA = new Vector3(), vNormB = new Vector3(), vPosedN = new Vector3(), vRotN = new Vector3();
    const vRestN = new Vector3(), vRestF = new Vector3(), nBone = new Vector3(), fBone = new Vector3(), vShift = new Vector3();
    const turnQ = new Quaternion();
    const skinMat = new Matrix3(), invSkin = new Matrix3(), invWorld = new Matrix3();
    const normWorld = new Matrix3(), invNormWorld = new Matrix3();

    let meshesUpdated = 0;

    for (const entry of analyzed) {
      const { mesh, isCloth, count, weld, restFacing, forearmVerts, muscleVerts, seatVerts, backVerts, activeTris } = entry;
      const source = mesh.geometry;
      const { position, normal, skinIndex, skinWeight } = source.attributes;
      mesh.updateMatrixWorld(true);

      const { worldMats, localLin } = buildBoneSkinMatrices(mesh);
      const before = new Float64Array(3 * count);
      const after = new Float64Array(3 * count);
      const sampled = new Uint8Array(count);
      const moved = new Uint8Array(count);

      const ensureSampled = i => {
        if (sampled[i]) return;
        sampled[i] = 1;
        mesh.getVertexPosition(i, vPosed).applyMatrix4(mesh.matrixWorld);
        before[3 * i] = after[3 * i] = vPosed.x;
        before[3 * i + 1] = after[3 * i + 1] = vPosed.y;
        before[3 * i + 2] = after[3 * i + 2] = vPosed.z;
      };

      const weights = mesh.morphTargetInfluences ?? [];
      const posBase = baseInfluence(source, weights, 'position');
      const normBase = baseInfluence(source, weights, 'normal');
      const morphNorms = source.morphAttributes.normal ?? [];
      const restNormal = (i, target) => {
        target.fromBufferAttribute(normal, i).multiplyScalar(normBase);
        for (let n = 0; n < morphNorms.length; n++) {
          if (weights[n]) target.addScaledVector(vDelta.fromBufferAttribute(morphNorms[n], i), weights[n]);
        }
        return target;
      };
      // Pinched skin is also lit wrongly. Where the forearm is turned back, `lit` and
      // `facing` carry the light and the surface of the bind pose through the turned joints.
      const lit = new Map();

      // --- Stage 1: Forearm pronation/supination twist redistribution ---
      if (twistActive) {
        const { boneRole } = anatomy;
        // The hand keeps its skin round for the wrist as the joints alone would pinch it.
        // Take the points between two others as they are at rest, or that shape would stay.
        const { sourceEdges = [], sourceVertexCount = count } = source.userData, resting = new Map();
        const restPoint = i => {
          let p = resting.get(i);
          if (p) return p;
          p = unposed(mesh, i, new Vector3());
          const edge = sourceEdges[i - sourceVertexCount];
          if (edge) {
            const [a, b] = edge.map(restPoint), [m, n] = edge.map(k => restNormal(k, new Vector3()));
            const sag = clamp(b.clone().sub(a).dot(n.clone().sub(m)) / 8, -0.001, 0.001);
            const between = a.clone().lerp(b, 0.5).addScaledVector(m.add(n).normalize(), sag);
            // Anything farther off is a shape of its own.
            if (between.distanceTo(p) < 0.003) p = between;
          }
          resting.set(i, p);
          return p;
        };
        for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
          const sideName = sideIdx === 0 ? 'left' : 'right';
          const info = twistData[sideName];
          const verts = forearmVerts[sideIdx];
          if (!info || !verts.length) continue;
          if (!isTurned(info)) continue;

          const { total, elbow, elbowPos, wristPos, forearmAxis, handAxis, bend, bendAxis, helperTwists } = info;
          const s = sideIdx === 0 ? 'l' : 'r';
          // The turn that each kind of joint carries now, by `forearmKind`.
          const carried = [0, elbow, total, ...['half', 'twist_01', 'twist_02', 'fold'].map(tag => helperTwists[`lowerarm_${tag}_${s}`] ?? 0)];

          const rebuilt = smoothstep(turnOf(info), 0, 0.1);
          for (const { i, t, mask } of verts) {
            ensureSampled(i);
            const targetTwist = forearmTwistProfile(t, total).twist, bent = bendWrist(t, info, vShift);

            // Morphed local vertex position before skinning (matches SkinnedMesh.getVertexPosition).
            if (isCloth || t < 0.8) unposed(mesh, i, vBind);
            else unposed(mesh, i, vBind).lerp(restPoint(i), rebuilt);

            vTarget.set(0, 0, 0);
            restNormal(i, vRestN);
            vRestF.fromArray(restFacing, 3 * weld[i]);
            const light = new Vector3(), facing = new Vector3();
            let wSum = 0, inArm = 0, turned = 0;
            for (let k = 0; k < 4; k++) {
              const b = skinIndex.getComponent(i, k);
              const w = skinWeight.getComponent(i, k);
              if (!w) continue;
              wSum += w;
              qBone.copy(vBind).applyMatrix4(worldMats[b]);
              nBone.copy(vRestN).transformDirection(worldMats[b]);
              fBone.copy(vRestF).transformDirection(worldMats[b]);
              if (boneRole.forearmSide[b] === sideIdx) {
                const kind = boneRole.forearmKind[b], ofHand = kind === 2;
                const angle = targetTwist - carried[kind], axis = ofHand ? handAxis : forearmAxis;
                rotateAroundAxis(qBone, ofHand ? wristPos : elbowPos, axis, angle);
                nBone.applyAxisAngle(axis, angle);
                fBone.applyAxisAngle(axis, angle);
                inArm += w;
                const swing = ofHand ? bent - bend : bent;
                rotateAroundAxis(qBone, wristPos, bendAxis, swing);
                nBone.applyAxisAngle(bendAxis, swing);
                fBone.applyAxisAngle(bendAxis, swing);
                turned += w * (Math.abs(angle) + Math.abs(swing));
              }
              vTarget.addScaledVector(qBone, w);
              light.addScaledVector(nBone, w);
              facing.addScaledVector(fBone, w);
            }
            if (light.lengthSq() > 1e-8 && facing.lengthSq() > 1e-8) {
              lit.set(i, { light: light.normalize(), facing: facing.normalize(), share: mask * smoothstep(turned, 0, 0.1) });
            }
            if (wSum > 0) vTarget.divideScalar(wSum);
            vTarget.addScaledVector(vShift, inArm / (wSum || 1));
            // Blend by mask (1.0 across the forearm shaft & wrist, smooth fade at boundary).
            after[3 * i] = lerp(after[3 * i], vTarget.x, mask);
            after[3 * i + 1] = lerp(after[3 * i + 1], vTarget.y, mask);
            after[3 * i + 2] = lerp(after[3 * i + 2], vTarget.z, mask);
            moved[i] = 1;
          }
        }
      }

      // --- Stage 2: Load- & pose-driven muscle tension ---
      if (muscleEnabled && muscleVerts.length) {
        const figScale = figure.root.scale.x || 1;
        const defScale = muscleData.scale * figScale;
        const boneWorldRot = new Map();
        const getBoneRot3 = b => {
          let r = boneWorldRot.get(b);
          if (!r) {
            r = new Matrix3().setFromMatrix4(worldMats[b]);
            // Normalize columns so scale isn't applied twice.
            const e = r.elements;
            for (let c = 0; c < 3; c++) {
              const len = Math.hypot(e[3 * c], e[3 * c + 1], e[3 * c + 2]) || 1;
              e[3 * c] /= len; e[3 * c + 1] /= len; e[3 * c + 2] /= len;
            }
            boneWorldRot.set(b, r);
          }
          return r;
        };

        for (const m of muscleVerts) {
          const groupName = MUSCLE_GROUPS[m.groupIdx];
          const sideName = m.sideIdx === 0 ? 'left' : 'right';
          const act = muscleData[sideName][groupName];
          if (act < 1e-4) continue;
          const amp = MUSCLE_PEAK[groupName] * defScale * act * m.outW;
          if (Math.abs(amp) < 1e-6) continue;

          ensureSampled(m.i);
          // Transform bind-pose outward direction into posed world space via dominant bone rotation.
          const domBone = skinIndex.getComponent(m.i, 0);
          vDir.set(m.dx, m.dy, m.dz).applyMatrix3(getBoneRot3(domBone)).normalize();
          after[3 * m.i] += vDir.x * amp;
          after[3 * m.i + 1] += vDir.y * amp;
          after[3 * m.i + 2] += vDir.z * amp;
          moved[m.i] = 1;
        }
      }

      // --- Stage 3: Seated thigh/glute & backrest soft-tissue compression ---
      if (seatEnabled && seatFrame && seatFrame.seatedShare > 0.01 && seatVerts.length && seatSurfaceY != null) {
        const {
          fwd, leftAxis, hipY, hipZ, frontLimit, backLimit,
          hipLX, hipRX, hipMidX, seatedShare, thighLen,
        } = seatFrame;
        const { depth, spreadRatio, contactBand, maxLateralSpread } = seatData;
        const softness = Math.max(0.005, 0.45 * depth);
        // If figure was freshly grounded so lowest vertex sits right at seatSurfaceY
        // (zero pre-penetration), gently settle posterior thigh underside toward the
        // seat plane while flattening & spreading glute/thigh soft tissue (strictly >= surfaceY!).
        const prePenetration = Math.max(0, seatSurfaceY - lowestSeatVertexY);
        const relaxAllowance = Math.max(0, depth * 0.85 - prePenetration);
        // The flesh under a thigh sinks until the seat carries it.
        const settle = Math.max(1e-4, 2.6 * depth);

        for (const { i, weight } of seatVerts) {
          ensureSampled(i);
          const px = after[3 * i], py = after[3 * i + 1], pz = after[3 * i + 2];
          const topFade = 1 - smoothstep(py - hipY, 0, 0.05 * thighLen);
          if (!topFade) continue;
          const along = px * fwd.x + pz * fwd.z;
          if (along > frontLimit + 0.06 * thighLen || along < backLimit - 0.06 * thighLen) continue;

          const frontFade = 1 - smoothstep(along, frontLimit - 0.04 * thighLen, frontLimit + 0.05 * thighLen);
          const backFade = smoothstep(along, backLimit - 0.05 * thighLen, backLimit + 0.05 * thighLen);
          const h = py - seatSurfaceY;
          // Behind the knee the skin and cloth of the lower leg hang past the seat.
          const hanging = smoothstep(along, frontLimit - 0.25 * thighLen, frontLimit - 0.1 * thighLen) * smoothstep(-h, 0.006, 0.02);
          const zoneW = weight * seatedShare * frontFade * backFade * topFade * (1 - hanging);
          if (zoneW < 1e-4) continue;

          const xCoord = px * leftAxis.x + pz * leftAxis.z;
          // Distance from this thigh's own centerline (anterior) or pelvis midline (posterior glutes).
          const inThigh = smoothstep(along - hipZ, 0.02 * thighLen, 0.14 * thighLen);
          const onLeft = xCoord >= hipMidX;
          const thighCenterX = onLeft ? hipLX : hipRX;
          const centerX = lerp(hipMidX, thighCenterX, inThigh);
          const dxFromCenter = xCoord - centerX;
          const sideSign = dxFromCenter >= 0 ? 1 : -1;

          // Posterior thigh gentle gravitational settle toward seat plane (clamped strictly >= 0)
          // PLUS monotonic C^1 flattening against y = seatSurfaceY (strictly >= seatSurfaceY!).
          const sinking = smoothstep(along - hipZ, -0.2 * thighLen, 0.2 * thighLen);
          const underThigh = 1 - smoothstep(along, frontLimit - 0.35 * thighLen, frontLimit - 0.08 * thighLen);
          const thighDrop = h > 0 ? 0.85 * settle * Math.tanh(h / settle) * sinking * underThigh * (1 - smoothstep(h, 0.03, 0.085)) : 0;
          const hSettled = h - thighDrop;
          const hFlat = flattenHeight(hSettled, softness, contactBand);

          // Blend vertical result; enforce strict zero seat-plane penetration when inside seat zone!
          let newH = lerp(h, hFlat, zoneW);
          if (newH < 0) {
            // Grows as the thighs come down, or all that hangs past the seat would jump up at once.
            const carried = smoothstep(seatedShare, 0, 0.5) * smoothstep(frontFade, 0, 0.2) * smoothstep(weight, 0, 0.45) * (1 - smoothstep(hanging, 0, 0.25));
            newH *= 1 - carried;
          }
          const dy = newH - h;

          // Volume-preserving lateral spread: proportional to effective vertical compression
          // (both direct upward flattening AND seated glute/thigh contact flattening).
          const directComp = Math.max(0, hFlat - hSettled);
          const contactSpreadCue = Math.max(prePenetration, relaxAllowance) * 0.85 * (1 - smoothstep(newH, 0.006, contactBand * 2.1));
          const vertComp = Math.max(directComp, contactSpreadCue);
          const latProfile = smoothstep(Math.abs(dxFromCenter), 0.015, 0.062) * (1 - smoothstep(newH, 0.04, Math.max(0.125, contactBand * 2.6)));
          // Keep inner thighs from crossing each other at the midline.
          const towardMidline = (onLeft && dxFromCenter < 0) || (!onLeft && dxFromCenter > 0);
          const innerGuard = towardMidline ? smoothstep(Math.abs(xCoord - hipMidX), 0.012, 0.045) * 0.45 : 1;
          const latShift = Math.min(maxLateralSpread, vertComp * spreadRatio * 1.25) * latProfile * innerGuard * zoneW * sideSign;

          if (Math.abs(dy) > 1e-6 || Math.abs(latShift) > 1e-6) {
            after[3 * i] = px + leftAxis.x * latShift;
            after[3 * i + 1] = py + dy;
            after[3 * i + 2] = pz + leftAxis.z * latShift;
            moved[i] = 1;
          }
        }
      }

      // Optional upper-back compression against a backrest plane: { point: [x,y,z], normal: [x,y,z], depth }
      if (seatEnabled && seatData?.backrest && backVerts.length) {
        const br = seatData.backrest;
        const brPoint = br.point?.isVector3 ? br.point : new Vector3().fromArray(br.point);
        const brNormal = (br.normal?.isVector3 ? br.normal.clone() : new Vector3().fromArray(br.normal)).normalize();
        const brDepth = br.depth == null ? 0.012 : clamp(finite(br.depth, 'backrest.depth'), 0, 0.03);
        const brSoft = Math.max(0.004, 0.45 * brDepth);
        const brBand = Math.max(0.035, 2.4 * brDepth);
        const brSide = new Vector3().crossVectors(Y_AXIS, brNormal).normalize();
        const spineW = new Vector3().setFromMatrixPosition(figure.bones.spine_03.matrixWorld);
        const midX = spineW.dot(brSide);

        for (const { i, weight } of backVerts) {
          ensureSampled(i);
          const px = after[3 * i], py = after[3 * i + 1], pz = after[3 * i + 2];
          const dist = (px - brPoint.x) * brNormal.x + (py - brPoint.y) * brNormal.y + (pz - brPoint.z) * brNormal.z;
          if (dist >= brBand) continue;
          const flat = flattenHeight(dist, brSoft, brBand);
          const push = Math.max(0, flat - dist) * weight;
          if (push < 1e-6) continue;
          const sideOff = (px * brSide.x + pz * brSide.z) - midX;
          const spread = Math.min(0.008, push * 0.35) * smoothstep(Math.abs(sideOff), 0.03, 0.12) * Math.sign(sideOff);
          after[3 * i] = px + brNormal.x * push + brSide.x * spread;
          after[3 * i + 1] = py + brNormal.y * push + brSide.y * spread;
          after[3 * i + 2] = pz + brNormal.z * push + brSide.z * spread;
          moved[i] = 1;
        }
      }

      // Check if any vertex actually moved meaningfully on this mesh.
      let anyMoved = false;
      for (let i = 0; i < count; i++) {
        if (!moved[i]) continue;
        const d = Math.abs(after[3 * i] - before[3 * i]) + Math.abs(after[3 * i + 1] - before[3 * i + 1]) + Math.abs(after[3 * i + 2] - before[3 * i + 2]);
        if (d > 1e-7) {
          anyMoved = true;
        } else {
          moved[i] = 0;
        }
      }
      if (!anyMoved) continue;

      // The light turns at the corners of every triangle that moved, on both sides of a seam.
      // Each of them takes all the triangles round it: with only those that moved, the light
      // would jump when one more sets in.
      const turning = new Uint8Array(count), around = moved.slice();
      for (let f = 0; f < activeTris.length; f += 3) {
        const a = activeTris[f], b = activeTris[f + 1], c = activeTris[f + 2];
        if (moved[a] || moved[b] || moved[c]) turning[weld[a]] = turning[weld[b]] = turning[weld[c]] = 1;
      }
      const touchedTris = [];
      for (let f = 0; f < activeTris.length; f += 3) {
        const corners = [activeTris[f], activeTris[f + 1], activeTris[f + 2]];
        if (!corners.some(i => turning[weld[i]])) continue;
        touchedTris.push(...corners);
        for (const i of corners) {
          ensureSampled(i);
          if (turning[weld[i]]) around[i] = 1;
        }
      }

      // Compute before/after area-weighted vertex normals over touched triangles.
      const normFrom = new Float64Array(3 * count);
      const normTo = new Float64Array(3 * count);
      for (let f = 0; f < touchedTris.length; f += 3) {
        const a = touchedTris[f], b = touchedTris[f + 1], c = touchedTris[f + 2];
        for (const [points, sums] of [[before, normFrom], [after, normTo]]) {
          vA.fromArray(points, 3 * a);
          vB.fromArray(points, 3 * b).sub(vA).cross(vC.fromArray(points, 3 * c).sub(vA));
          for (const i of [weld[a], weld[b], weld[c]]) {
            sums[3 * i] += vB.x; sums[3 * i + 1] += vB.y; sums[3 * i + 2] += vB.z;
          }
        }
      }

      // Reuse or allocate owned geometry sharing all other attributes & indices.
      const previous = cache.get(mesh);
      if (previous && previous.source !== source) {
        releaseShared(previous.geometry, previous.source);
        cache.delete(mesh);
      }
      const reuse = cache.get(mesh);
      const geometry = reuse ? reuse.geometry : shareGeometry(source);
      const posAttr = copyAttr(position, reuse?.geometry.attributes.position);
      const normAttr = copyAttr(normal, reuse?.geometry.attributes.normal);
      geometry.attributes = { ...source.attributes, position: posAttr, normal: normAttr };
      geometry.setIndex(source.index);
      geometry.setDrawRange(source.drawRange.start, source.drawRange.count);
      geometry.groups = source.groups.slice();
      geometry.userData = { ...source.userData };
      geometry.morphAttributes = source.morphAttributes;
      geometry.morphTargetsRelative = source.morphTargetsRelative;

      invWorld.setFromMatrix4(mesh.matrixWorld.clone().invert());
      normWorld.getNormalMatrix(mesh.matrixWorld);
      invNormWorld.copy(normWorld).invert();
      for (let i = 0, k = 0; i < count; i++, k += 3) {
        if (!around[i]) continue;
        skinLinearAt(skinIndex, skinWeight, localLin, i, skinMat);
        if (Math.abs(skinMat.determinant()) < 1e-8) continue;
        invSkin.copy(skinMat).invert();

        if (moved[i] && Math.abs(posBase) > 1e-8) {
          vDelta.set(after[k] - before[k], after[k + 1] - before[k + 1], after[k + 2] - before[k + 2]);
          vDelta.applyMatrix3(invWorld).applyMatrix3(invSkin).multiplyScalar(1 / posBase);
          posAttr.setXYZ(i, posAttr.getX(i) + vDelta.x, posAttr.getY(i) + vDelta.y, posAttr.getZ(i) + vDelta.z);
        }

        vNormA.fromArray(normFrom, 3 * weld[i]);
        vNormB.fromArray(normTo, 3 * weld[i]);
        if (vNormA.lengthSq() > 1e-16 && vNormB.lengthSq() > 1e-16 && Math.abs(normBase) > 1e-8) {
          vNormB.normalize();
          restNormal(i, vPosedN).applyMatrix3(skinMat).applyMatrix3(normWorld);
          vRotN.copy(vPosedN).applyQuaternion(turnQ.setFromUnitVectors(vNormA.normalize(), vNormB));
          const bright = lit.get(i);
          if (bright) {
            const size = vRotN.length();
            bright.light.applyQuaternion(turnQ.setFromUnitVectors(bright.facing, vNormB)).multiplyScalar(size);
            vRotN.lerp(bright.light, bright.share).setLength(size);
          }
          vRotN.sub(vPosedN).applyMatrix3(invNormWorld).applyMatrix3(invSkin).multiplyScalar(1 / normBase);
          vOrig.fromBufferAttribute(normAttr, i).add(vRotN).normalize();
          normAttr.setXYZ(i, vOrig.x, vOrig.y, vOrig.z);
        }
      }

      upload(posAttr);
      upload(normAttr);
      geometry.boundingBox = geometry.boundingSphere = null;

      // Preserve deformed positions/normals across mesh.updateMatrixWorld() calls
      // (hand rounding in round.mjs rewrites wrist vertices on updateMatrixWorld).
      const pinnedIds = [];
      for (let i = 0; i < count; i++) if (around[i]) pinnedIds.push(i);
      const pinCount = pinnedIds.length;
      const pinIdx = Uint32Array.from(pinnedIds);
      const pinPos = new Float32Array(pinCount * 3);
      const pinNorm = new Float32Array(pinCount * 3);
      for (let n = 0; n < pinCount; n++) {
        const i = pinIdx[n];
        pinPos[3 * n] = posAttr.getX(i); pinPos[3 * n + 1] = posAttr.getY(i); pinPos[3 * n + 2] = posAttr.getZ(i);
        pinNorm[3 * n] = normAttr.getX(i); pinNorm[3 * n + 1] = normAttr.getY(i); pinNorm[3 * n + 2] = normAttr.getZ(i);
      }

      const prevUpdate = mesh.updateMatrixWorld;
      mesh.updateMatrixWorld = function (force) {
        prevUpdate.call(this, force);
        if (this.geometry !== geometry) return;
        const pArr = posAttr.array, nArr = normAttr.array;
        let dirtyP = false, dirtyN = false;
        for (let n = 0; n < pinCount; n++) {
          const o = 3 * pinIdx[n], m = 3 * n;
          if (pArr[o] !== pinPos[m] || pArr[o + 1] !== pinPos[m + 1] || pArr[o + 2] !== pinPos[m + 2]) {
            pArr[o] = pinPos[m]; pArr[o + 1] = pinPos[m + 1]; pArr[o + 2] = pinPos[m + 2];
            dirtyP = true;
          }
          if (nArr[o] !== pinNorm[m] || nArr[o + 1] !== pinNorm[m + 1] || nArr[o + 2] !== pinNorm[m + 2]) {
            nArr[o] = pinNorm[m]; nArr[o + 1] = pinNorm[m + 1]; nArr[o + 2] = pinNorm[m + 2];
            dirtyN = true;
          }
        }
        if (dirtyP) upload(posAttr);
        if (dirtyN) upload(normAttr);
      };

      const record = { mesh, source, geometry, refresh: followSource(geometry, source) };
      cache.set(mesh, record);
      active.push({ ...record, box: mesh.boundingBox, sphere: mesh.boundingSphere, culling: mesh.frustumCulled, prevUpdate });
      mountGeometry(mesh, geometry, source, record.refresh);
      mesh.frustumCulled = false;
      if (mesh.isSkinnedMesh) mesh.boundingBox = mesh.boundingSphere = null;
      meshesUpdated++;
    }

    return {
      forearmTwist: twistData,
      muscleTension: muscleData,
      seat: seatData,
      meshesUpdated,
    };
  }

  return {
    apply,
    clear,
    dispose() {
      if (disposed) return;
      clear();
      for (const { source, geometry } of cache.values()) releaseShared(geometry, source);
      cache.clear();
      disposed = true;
    },
  };
}
