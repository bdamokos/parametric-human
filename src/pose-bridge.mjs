// Apply joint controls to any figure with the contract's joint names. Bone roll
// and the rest pose differ between rigs, so all rotations are relative to the
// bind pose, which is captured once. Create the bridge before moving the root.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { shareArms } from './arm-share.mjs';
import { aimAngles, createGazeDriver, gazeOf, steadyEyes } from './gaze.mjs';
import { createHelperDriver } from './shared/helpers.mjs';
import { looseFingers, wristExtension } from './shared/finger-coupling.mjs';
import { turnFolds } from './shared/hinge-fold.mjs';
import { anglesOf, handModel } from './shared/hand-model.mjs';
import { ownRestingHands, restingAngles } from './shared/hand-library.mjs';
import { restingSteps } from './shared/hand-contact.mjs';
import { DEG, DOWN, X, Y, Z, finite, positive, turn, worldPoint, worldRotation } from './math.mjs';
import { hang, sampleClothes, solveArmClearance } from './shared/arm-clearance.mjs';
import { contactSurfaces, motionStates } from './shared/cloth.mjs';
import { findLap, restHands } from './shared/lap-hands.mjs';
import { finish, incomplete } from './shared/pose-grid.mjs';
import { limitRoll, shoulderGirdle } from './shared/shoulder-girdle.mjs';
import { checkPose, expectNames } from './shared/pose-names.mjs';
import { groundPose } from './support-fit.mjs';

const { referenceHeight, referenceHipHeight, trunkShares, headShares, headAim } = contract.pose;
const { articulators } = contract.skeleton;
const required = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  ...['clavicle', 'scapula', 'upperarm', 'lowerarm', 'hand', 'middle_01', 'thigh', 'calf', 'foot'].flatMap(n => [n + '_l', n + '_r'])];
// The rest angle of a head at the end of the range of `asymmetry.head`, in degrees.
const HEAD_TILT = 3;
const limbs = [['upperarm', 'lowerarm'], ['lowerarm', 'hand'], ['hand', 'middle_01'], ['thigh', 'calf'], ['calf', 'foot']];
const sides = [['l', 1], ['r', -1]];

const rx = (degrees = 0) => turn(X, degrees * DEG);
const ry = (degrees = 0) => turn(Y, degrees * DEG);
const rz = (degrees = 0) => turn(Z, degrees * DEG);
const chain = (...rotations) => rotations.reduce((a, b) => a.multiply(b), new Quaternion());
const blend = (a, b, t) => a.clone().slerp(b, t);

// Joint controls to rotations in the figure's own frame.
const ball = ({ raise = 0, abduct = 0, twist = 0 } = {}, sign) => chain(rz(abduct * sign), rx(-raise), ry(twist * sign));
// The upper arm rolls no further than a shoulder can, and its forearm with it.
function shoulderTurn(controls = {}, s, sign) {
  const swing = ball({ ...controls, twist: 0 }, sign);
  return swing.multiply(ry(limitRoll(s, swing, controls.twist ?? 0) * sign));
}
const wristTurn = ({ flex = 0, abduct = 0, twist = 0 } = {}, sign) => chain(rz(abduct * sign), rx(-flex), ry(twist * sign));
const trunk = ({ lean, twist, side = 0 } = {}) => chain(rx(lean), ry(twist), rz(-side));
function bodyFrames({ spine, head = {}, neck = {}, ...joints }) {
  const both = key => (head[key] ?? 0) + (neck[key] ?? 0);
  const chest = trunk(spine);
  const frames = { chest, head: chain(chest, rx(both('pitch')), ry(both('yaw')), rz(-both('tilt'))) };
  for (const [s, sign] of sides) {
    const flex = name => joints[name + '_' + s]?.flex ?? 0;
    const upperarm = chain(chest, shoulderTurn(joints['shoulder_' + s], s, sign));
    const lowerarm = chain(upperarm, rx(-flex('elbow')));
    const thigh = ball(joints['hip_' + s], sign);
    const calf = chain(thigh, rx(flex('knee')));
    Object.assign(frames, {
      ['upperarm_' + s]: upperarm,
      ['lowerarm_' + s]: lowerarm,
      ['hand_' + s]: chain(lowerarm, wristTurn(joints['wrist_' + s], sign)),
      ['thigh_' + s]: thigh,
      ['calf_' + s]: calf,
      ['foot_' + s]: chain(calf, rx(flex('ankle')), rz(-(joints['ankle_' + s]?.invert ?? 0) * sign)),
    });
  }
  return frames;
}

// How a hanging hand stands on its forearm.
const hangingWrist = sign => chain(turn(X, hang.wrist), turn(Y, sign * hang.hand));
// A free arm drops from a leaning chest. The shoulder carries it part of the
// way and turns it with the trunk.
function hangingArm(chest, s, sign, offset = {}) {
  const plumb = new Quaternion(0, chest.y, 0, chest.w).normalize();
  const { ['shoulder_' + s]: shoulder = {}, ['elbow_' + s]: elbow = {}, ['wrist_' + s]: wrist } = offset;
  const upperarm = chain(blend(chest, plumb, .8), ball(shoulder, sign), turn(Z, sign * hang.abduct), turn(X, hang.back), turn(Y, -sign * hang.roll));
  const lowerarm = chain(upperarm, turn(X, -hang.flex), rx(-(elbow.flex ?? 0)), turn(Y, sign * hang.supinate));
  const hand = chain(lowerarm, wristTurn(wrist, sign), hangingWrist(sign));
  return { ['upperarm_' + s]: upperarm, ['lowerarm_' + s]: lowerarm, ['hand_' + s]: hand };
}

// A hanging hand: its joint angles and the constant local rotations of its digits.
function* hangingHand(skeleton, side, near) {
  const model = skeleton && handModel(skeleton, side);
  if (!model?.complete) return { turns: [] };
  // Hands of its own are the same at every level, so their skin is always asked.
  const angles = near || ownRestingHands(skeleton) ? yield* restingSteps(model) : restingAngles(model);
  model.solve(angles);
  return { model, angles, turns: model.hinges.map(({ bone, local }) => [bone, local.clone()]) };
}

// Both hands as they hang, the left one first.
export function* restingHands(figure) {
  const hands = [];
  figure.root.updateMatrixWorld(true);
  for (const [s] of sides) {
    yield;
    hands.push(yield* hangingHand(figure.skeleton, s, figure.atLeast?.('skin', 'mapped')));
  }
  return hands;
}

export function createPoseBridge(figure, options = {}, hands = finish(restingHands(figure))) {
  expectNames(options, ['heightScale', 'fitSupports', 'floorY', 'seatBox', 'hipHeight', 'headTilt'], 'the options');
  const { root, bones } = figure;
  const nativeHeight = positive(figure.nativeHeight, 'nativeHeight');
  const heightScale = positive(options.heightScale ?? 1, 'heightScale'), { hipHeight } = options;
  for (const name of required) if (!bones[name]) throw new Error('Missing joint ' + name);

  root.updateMatrixWorld(true);
  const pelvisPosition = bones.pelvis.position.clone(), carrier = bones.pelvis.parent, carrierPosition = carrier.position.clone();
  const bind = {};
  for (const [name, bone] of Object.entries(bones)) {
    bind[name] = { p: worldPoint(bone), q: worldRotation(bone), local: bone.quaternion.clone() };
  }
  const gaze = createGazeDriver(figure), driveHelpers = createHelperDriver(figure);
  const hip = bind.thigh_l.p.clone().lerp(bind.thigh_r.p, .5);
  const eyeLevel = gaze && bind.eye_l.p.clone().lerp(bind.eye_r.p, .5);
  // Straighten the rest pose, so zero controls mean hanging limbs on every rig.
  for (const [s] of sides) for (const [from, to] of limbs) {
    const start = bind[from + '_' + s];
    const axis = bind[to + '_' + s].p.clone().sub(start.p).normalize();
    start.q.premultiply(new Quaternion().setFromUnitVectors(axis, DOWN));
  }
  const girdle = shoulderGirdle(figure.skeleton ?? figure.lod[0].find(mesh => mesh.skeleton).skeleton);
  const armBones = sides.flatMap(([s], i) => [
    ...['clavicle_', 'scapula_', 'upperarm_', 'upperarm_half_', 'upperarm_twist_01_', 'upperarm_twist_02_', 'lowerarm_', 'hand_'].map(n => bones[n + s]),
    ...hands[i].turns.map(([bone]) => bone)]).filter(Boolean);
  let world = new Quaternion(), hanging = null;

  function place(name, frame) {
    const bone = bones[name];
    bone.quaternion.copy(worldRotation(bone.parent).invert()).multiply(world).multiply(frame).multiply(bind[name].q).normalize();
    finite(bone.quaternion.lengthSq(), 'rotation for ' + name);
    bone.updateWorldMatrix(false, false);
  }

  // Joint angles of the fingers by name, on top of the hand as it hangs.
  function curl(side, angles) {
    const i = ['left', 'right'].indexOf(side);
    if (i < 0) throw new RangeError('Expected fingers for left or right');
    const { model, angles: hung } = hands[i];
    if (!model) return;
    model.solve(anglesOf(model, angles, hung));
    for (const { bone, local } of model.hinges) bone.quaternion.copy(local);
  }

  // How far controls bend a wrist back from `rest`, in radians. How the palm
  // faces decides which of them do: beside the thigh it is `abduct`.
  const palms = sides.map(([s], i) => hands[i].model?.palm.normal.clone().applyQuaternion(bind['hand_' + s].q));
  function bentBack(i, { flex = 0, abduct = 0, twist = 0 } = {}, rest = new Quaternion()) {
    if (!(flex || abduct) || !palms[i]) return 0;
    const turned = chain(wristTurn({ flex, abduct, twist }, sides[i][1]), rest);
    return wristExtension(DOWN, palms[i], turned) - wristExtension(DOWN, palms[i], rest);
  }
  // Loose fingers follow the wrist, from the hand as it hangs or from the bind pose.
  function loosen(i, back, values) {
    if (!back) return;
    const { model } = hands[i];
    model.solve(looseFingers(model, values, back));
    for (const { bone, local } of model.hinges) bone.quaternion.copy(local);
  }

  // Hardly anyone holds the head quite upright.
  const resting = rz(-HEAD_TILT * (options.headTilt ?? 0));
  function placeHead(chest, upright) {
    const head = upright.clone().multiply(resting);
    place('neck_01', blend(chest, head, headShares.neck_01));
    place('head', blend(chest, head, headShares.head));
  }

  // Turn the head until the eyes face the target. The eyes sit above and in
  // front of the neck, so a near target needs a few passes to settle.
  function aimHead(chest, { headTarget: target, headShare }) {
    const toChest = chain(world, chest).invert();
    let head = chest;
    for (let pass = 0; pass < (eyeLevel ? 6 : 1); pass++) {
      const origin = worldPoint(bones.neck_01);
      if (eyeLevel) {
        const scale = root.scale.x, neck = blend(chest, head, headShares.neck_01);
        origin.add(bind.head.p.clone().sub(bind.neck_01.p).multiplyScalar(scale).applyQuaternion(chain(world, neck)))
          .add(eyeLevel.clone().sub(bind.head.p).multiplyScalar(scale).applyQuaternion(chain(world, head)));
      }
      const { yaw, pitch } = aimAngles(target.clone().sub(origin).applyQuaternion(toChest));
      head = chain(chest,
        ry(headShare * MathUtils.clamp(yaw / DEG, -headAim.yaw, headAim.yaw)),
        rx(headShare * MathUtils.clamp(pitch / DEG, -headAim.up, headAim.down)));
    }
    return head;
  }

  // Aim last, because a contact fit can still move the whole figure.
  function look(entry) {
    const { joints = {} } = entry, aim = gazeOf(entry);
    let { eyes } = entry;
    const share = aim?.headWeight ?? (aim && !joints.head && !joints.neck ? 1 : 0);
    if (share > 0) {
      const { chest, head } = bodyFrames(joints);
      const { pitch, yaw, tilt } = aim.headOffset ?? {};
      const aimed = blend(head, chain(aimHead(chest, aim), rx(pitch), ry(yaw), rz(-(tilt ?? 0))), share);
      placeHead(chest, aimed);
      if (aim.steady) eyes = steadyEyes(eyes, head, aimed, aim.steady, aim.line);
    }
    root.updateMatrixWorld(true);
    if (!gaze) return {};
    if (!aim && !eyes) {
      gaze.setAngles({});
      return {};
    }
    const weight = aim ? aim.weight ?? (eyes ? 0 : 1) : 0;
    return { gaze: weight ? gaze.lookAt(aim.target, { angles: eyes, offset: aim.eyeOffset, weight }) : gaze.setAngles(eyes ?? {}) };
  }

  function apply(entry) {
    const { x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0 } = entry.root ?? {};
    for (const value of [x, y, z, yaw, pitch, roll]) finite(value, 'root value');
    const scale = positive(entry.scale ?? nativeHeight / referenceHeight, 'pose scale') * heightScale;
    const height = referenceHeight * scale;
    // A previous absolute solver may have translated the pelvis or its root
    // joint. Restore the bind origin before fitting the new pose and its garments.
    bones.pelvis.position.copy(pelvisPosition);
    if (carrier !== root) carrier.position.copy(carrierPosition);
    // The jaw and tongue were set together with the face.
    for (const [name, bone] of Object.entries(bones)) if (!articulators[name]) bone.quaternion.copy(bind[name].local);
    world = chain(turn(Y, yaw), rx(pitch), ry(roll));
    root.quaternion.copy(world);
    root.scale.setScalar(height / nativeHeight);
    root.position.set(x, y + (hipHeight ? hipHeight * root.scale.x : referenceHipHeight * scale), z)
      .sub(hip.clone().multiplyScalar(root.scale.x).applyQuaternion(world));
    root.updateMatrixWorld(true);
    const hips = trunk(entry.joints?.pelvis);
    if (entry.joints?.pelvis) place('pelvis', hips);

    // Reserve explicitly controlled limbs for the caller.
    const upright = contactSurfaces.has(figure.skeleton) && entry.base !== 'kneel' && entry.base !== 'floor_sit';
    const joints = { ...entry.joints }, free = { up: Y.clone().applyQuaternion(world), posed: true };
    for (const [s] of sides) {
      const name = s === 'l' ? 'left' : 'right', idle = !joints['shoulder_' + s] && !joints['elbow_' + s] && !joints['wrist_' + s];
      // A hand on its place that brings the joints of its arm leaves nothing to hang.
      const { joints: led, weight, under } = entry.hands?.['hand_' + s] ?? {};
      free[name] = upright && idle && !(led && weight >= 1 && !under);
      // Kneeling arms rest at zero controls, so a beat starts there.
      if (idle && !upright) Object.assign(joints, entry.armOffset?.[name]);
    }
    const { chest, head, ...frames } = bodyFrames(joints);
    sides.forEach(([s, sign], i) => {
      const name = s === 'l' ? 'left' : 'right';
      if (!free[name]) {
        if (!entry.fingers?.[name]) loosen(i, bentBack(i, joints['wrist_' + s]), hands[i].model?.rest);
        return;
      }
      const offset = entry.armOffset?.[name];
      Object.assign(frames, hangingArm(chest, s, sign, offset));
      for (const [bone, q] of hands[i].turns) bone.quaternion.copy(q);
      if (!entry.fingers?.[name]) loosen(i, bentBack(i, offset?.['wrist_' + s], hangingWrist(sign)), hands[i].angles);
    });
    for (const [side, angles] of Object.entries(entry.fingers ?? {})) curl(side, angles);
    // `bend` leans the lower spine to one side while the chest stays as it is.
    const { bend = 0 } = joints.spine ?? {};
    for (const [name, share] of Object.entries(trunkShares)) place(name, blend(hips, chest, share).premultiply(rz(-1.5 * bend * (1 - share))));
    const toChest = chest.clone().invert();
    for (const [s] of sides) {
      const { lift, protract } = joints['clavicle_' + s] ?? {}, side = s === 'l' ? 'left' : 'right', push = entry.handForce?.[side];
      const controls = girdle.controls[s] = {
        lift, protract, dominant: entry.dominantHand === side,
        force: push && new Vector3().fromArray(push).applyQuaternion(chain(world, chest).invert()),
      };
      girdle.pose(s, toChest.clone().multiply(frames['upperarm_' + s]), controls);
    }
    for (const [name, frame] of Object.entries(frames)) place(name, frame);
    placeHead(chest, head);
    driveHelpers();
    hanging = null;
    if (free.left || free.right) {
      hanging = { free, seated: Boolean(entry.seat), rest: entry.handRest, offset: entry.armOffset ?? {}, chest, arms: armBones.map(b => b.quaternion.clone()) };
      sampleClothes(figure.skeleton);
      restArms();
    }
    root.updateMatrixWorld(true);
    return { height };
  }

  // A beat of the hands starts from where they rest on the lap. What would
  // press a hand into it fades out.
  function liftArm(s, { ['shoulder_' + s]: shoulder, ['elbow_' + s]: elbow, ['wrist_' + s]: wrist = {} }) {
    const { chest } = hanging, sign = s === 'l' ? 1 : -1, facing = world.clone().invert(), names = ['upperarm_', 'lowerarm_', 'hand_'].map(name => name + s);
    const [upperarm, lowerarm, hand] = names.map(name => facing.clone().multiply(worldRotation(bones[name])).multiply(bind[name].q.clone().invert()));
    const turned = share => {
      const up = chain(chest, new Quaternion().slerp(ball(shoulder, sign), share), chest.clone().invert(), upperarm);
      return [up, chain(up, rx(-share * (elbow?.flex ?? 0)), upperarm.clone().invert(), lowerarm)];
    };
    const [from, joint, to] = names.map(name => worldPoint(bones[name])), [up, low] = turned(1);
    const swung = (start, end, before, after) => end.clone().sub(start).applyQuaternion(chain(world, after, before.clone().invert(), facing));
    const rise = swung(from, joint, upperarm, up).add(swung(joint, to, lowerarm, low)).add(from).sub(to);
    const thigh = worldPoint(bones['calf_' + s]).sub(worldPoint(bones['thigh_' + s]));
    const share = MathUtils.smoothstep(rise.dot(Y.clone().projectOnPlane(thigh).normalize()), 0, .04 * thigh.length());
    if (!share) return;
    const [arm, forearm] = share < 1 ? turned(share) : [up, low], ease = angle => share * (angle ?? 0);
    girdle.pose(s, chest.clone().invert().multiply(arm), girdle.controls[s]);
    place(names[0], arm);
    place(names[1], forearm);
    place(names[2], chain(forearm, rz(ease(wrist.abduct) * sign), rx(-ease(wrist.flex)), ry(ease(wrist.twist) * sign), lowerarm.clone().invert(), hand));
    const i = s === 'l' ? 0 : 1, back = bentBack(i, { flex: ease(wrist.flex), abduct: ease(wrist.abduct), twist: ease(wrist.twist) });
    if (back) loosen(i, back, hands[i].model.measure());
  }

  // Sample the skinned armhole, then follow the corrected swing.
  function restArms() {
    solveArmClearance(figure.skeleton, hanging.free);
    driveHelpers();
  }

  // The clothes drape once the body is posed, on the level that drapeClothes
  // returns. Where that moves them, let the arms down again on their final
  // shape. Seated, the hands come to rest on the lap where there is one.
  function settleArms(drapeClothes) {
    if (!hanging) return false;
    const level = drapeClothes();
    if (incomplete()) return false;
    if (sampleClothes(figure.skeleton, level) < 1e-6 && !hanging.seated) return false;
    armBones.forEach((b, i) => b.quaternion.copy(hanging.arms[i]));
    root.updateMatrixWorld(true);
    driveHelpers();
    const { free, seated, rest, offset } = hanging;
    const lap = seated && findLap(figure.skeleton, ['left', 'right'].filter(side => free[side]), rest);
    if (lap) for (const side of ['left', 'right']) free[side] &&= lap.share[side] < 1;
    restArms();
    if (lap && (lap.share.left || lap.share.right)) {
      restHands(figure.skeleton, lap, level, side => offset[side] && liftArm(side[0], offset[side]));
      driveHelpers();
    }
    root.updateMatrixWorld(true);
    return true;
  }

  const shared = shareArms(bones, apply, settleArms, side => turnFolds(girdle.skeleton, bones['lowerarm_' + side[0]]));
  function setPose(entry, level) {
    checkPose(entry);
    const controls = figure.updateControls?.(entry, level);
    // The seat bears trousers as it presses them.
    const worn = entry.seat && motionStates.get(figure);
    const state = groundPose(figure, worn ? pose => {
      const applied = shared.apply(pose);
      worn.sit();
      return applied;
    } : shared.apply, entry, options);
    if (worn) worn.sit(false);
    // What a solver has the figure look at may depend on where the body is now.
    if (typeof entry.gaze?.target === 'function') entry.gaze.target = entry.gaze.target();
    const seen = look(entry);
    reaching = entry.hands;
    reach(true);
    return { ...state, ...seen, ...controls };
  }
  // Hands with a target of their own come last, because the target may sit on
  // the head. createTouch supplies the solver.
  let reaching;
  function reach(fresh) {
    if (!reaching || !figure.reach?.(reaching, fresh)) return;
    driveHelpers();
    root.updateMatrixWorld(true);
  }
  function settle(drapeClothes) {
    if (shared.settleArms(drapeClothes)) reach(false);
  }
  return Object.assign(setPose, { settleArms: settle, look });
}
