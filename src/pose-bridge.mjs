// Apply joint controls to any figure with the contract's joint names. Bone roll
// and the rest pose differ between rigs, so all rotations are relative to the
// bind pose, which is captured once. Create the bridge before moving the root.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { shareArms } from './arm-share.mjs';
import { aimAngles, createGazeDriver, gazeOf, steadyEyes } from './gaze.mjs';
import { createHelperDriver } from './helpers.mjs';
import { DEG, DOWN, X, Y, Z, finite, positive, turn, worldPoint, worldRotation } from './math.mjs';
import { hang, sampleClothes, solveArmClearance } from './shared/arm-clearance.mjs';
import { contactSurfaces, motionStates } from './shared/cloth.mjs';
import { restHands } from './shared/lap-hands.mjs';
import { rhythmFromDirection } from './shared/scapulohumeral.mjs';
import { groundPose } from './support-fit.mjs';

const { referenceHeight, referenceHipHeight, trunkShares, headShares, headAim, clavicle } = contract.pose;
const required = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  ...['clavicle', 'upperarm', 'lowerarm', 'hand', 'middle_01', 'thigh', 'calf', 'foot'].flatMap(n => [n + '_l', n + '_r'])];
const limbs = [['upperarm', 'lowerarm'], ['lowerarm', 'hand'], ['hand', 'middle_01'], ['thigh', 'calf'], ['calf', 'foot']];
const sides = [['l', 1], ['r', -1]];

const rx = (degrees = 0) => turn(X, degrees * DEG);
const ry = (degrees = 0) => turn(Y, degrees * DEG);
const rz = (degrees = 0) => turn(Z, degrees * DEG);
const chain = (...rotations) => rotations.reduce((a, b) => a.multiply(b), new Quaternion());
const blend = (a, b, t) => a.clone().slerp(b, t);

// Joint controls to rotations in the figure's own frame.
const ball = ({ raise = 0, abduct = 0, twist = 0 } = {}, sign) => chain(rz(abduct * sign), rx(-raise), ry(twist * sign));
const trunk = ({ lean, twist, side = 0 } = {}) => chain(rx(lean), ry(twist), rz(-side));
function bodyFrames({ spine, head = {}, neck = {}, ...joints }) {
  const both = key => (head[key] ?? 0) + (neck[key] ?? 0);
  const chest = trunk(spine);
  const frames = { chest, head: chain(chest, rx(both('pitch')), ry(both('yaw')), rz(-both('tilt'))) };
  for (const [s, sign] of sides) {
    const flex = name => joints[name + '_' + s]?.flex ?? 0;
    const { flex: bend = 0, abduct = 0, twist = 0 } = joints['wrist_' + s] ?? {};
    const upperarm = chain(chest, ball(joints['shoulder_' + s], sign));
    const lowerarm = chain(upperarm, rx(-flex('elbow')));
    const thigh = ball(joints['hip_' + s], sign);
    const calf = chain(thigh, rx(flex('knee')));
    Object.assign(frames, {
      ['upperarm_' + s]: upperarm,
      ['lowerarm_' + s]: lowerarm,
      ['hand_' + s]: chain(lowerarm, rz(abduct * sign), rx(-bend), ry(twist * sign)),
      ['thigh_' + s]: thigh,
      ['calf_' + s]: calf,
      ['foot_' + s]: chain(calf, rx(flex('ankle')), rz(-(joints['ankle_' + s]?.invert ?? 0) * sign)),
    });
  }
  return frames;
}

// A free arm drops from a leaning chest. The shoulder carries it part of the
// way and turns it with the trunk.
function hangingArm(chest, s, sign, offset = {}) {
  const plumb = new Quaternion(0, chest.y, 0, chest.w).normalize();
  const { ['shoulder_' + s]: shoulder = {}, ['elbow_' + s]: elbow = {}, ['wrist_' + s]: wrist = {} } = offset;
  const upperarm = chain(blend(chest, plumb, .8), ball(shoulder, sign), turn(Z, sign * hang.abduct), turn(X, hang.back), turn(Y, -sign * hang.roll));
  const lowerarm = chain(upperarm, turn(X, -hang.flex), rx(-(elbow.flex ?? 0)), turn(Y, sign * hang.supinate));
  const hand = chain(lowerarm, rz((wrist.abduct ?? 0) * sign), rx(-(wrist.flex ?? 0)), ry((wrist.twist ?? 0) * sign), turn(X, hang.wrist), turn(Y, sign * hang.hand));
  return { ['upperarm_' + s]: upperarm, ['lowerarm_' + s]: lowerarm, ['hand_' + s]: hand };
}

// The fingers of a hanging hand curl a little more towards the last one and
// close their fan. The thumb drops beside the index finger. Constant local
// rotations, measured from the straightened hand with its palm facing in.
const curl = { index: [3, 11, 7], middle: [6, 15, 9], ring: [9, 18, 10], pinky: [10, 19, 10] };
const thumb = [[.60, -.60, .53], [.42, -.79, .45], [.22, -.91, .35]];
function hangingHand(bones, bind, s, sign) {
  const straight = bind['hand_' + s].q.clone().multiply(worldRotation(bones['hand_' + s]).invert()), result = [];
  for (const digit of ['thumb', ...Object.keys(curl)]) {
    const joints = [1, 2, 3].map(k => bones[digit + '_0' + k + '_' + s]);
    if (!joints.every(Boolean)) continue;
    const at = joints.map(worldPoint), along = at.map((p, k) => (k < 2 ? at[k + 1].clone().sub(p) : p.clone().sub(at[1]))
      .normalize().applyQuaternion(straight));
    let parent = bind['hand_' + s].q, bend = 0;
    joints.forEach((bone, k) => {
      const frame = new Quaternion();
      if (digit === 'thumb') {
        const [inward, down, forward] = thumb[k];
        frame.setFromUnitVectors(along[k], new Vector3(-sign * inward, down, forward).normalize());
      } else {
        bend += curl[digit][k];
        frame.copy(rz(-sign * bend)).multiply(turn(X, .55 * Math.atan2(along[0].z, -along[0].y)));
      }
      const world = frame.multiply(straight).multiply(worldRotation(bone));
      result.push([bone, parent.clone().invert().multiply(world).normalize()]);
      parent = world;
    });
  }
  return result;
}

// Shoulder-girdle rhythm. The lift fades for an arm swung behind the chest,
// except when it is raised high.
export function clavicleLift(chest, upperarm) {
  const arm = DOWN.clone().applyQuaternion(upperarm).applyQuaternion(chest.clone().invert());
  const elevation = Math.acos(MathUtils.clamp(-arm.y, -1, 1)) / DEG;
  const behind = MathUtils.smoothstep(-arm.z, ...clavicle.behind) * (1 - MathUtils.smoothstep(elevation, ...clavicle.high));
  return MathUtils.clamp((elevation - clavicle.start) * clavicle.share, 0, clavicle.max) * (1 - behind);
}

// How the clavicle turns against the chest under a posed upper arm. axis is
// its resting direction. It carries the upper blade in this rig, so ease into
// the blade's upward rotation and posterior roll as the arm passes the head.
export function collarTurn(chest, upperarm, side, sign, axis) {
  const direction = DOWN.clone().applyQuaternion(upperarm).applyQuaternion(chest.clone().invert());
  const overhead = MathUtils.smoothstep(direction.y, .50, .98), rhythm = rhythmFromDirection(direction, side);
  const roll = rhythm.clavicle.posteriorRoll * .28 * overhead;
  const upward = MathUtils.lerp(clavicleLift(chest, upperarm), rhythm.scapula.upwardRotation / DEG, .12 * overhead);
  return chain(rz(sign * upward), turn(axis, -sign * roll));
}

export function createPoseBridge(figure, options = {}) {
  const { root, bones } = figure;
  const nativeHeight = positive(figure.nativeHeight, 'nativeHeight');
  const heightScale = positive(options.heightScale ?? 1, 'heightScale');
  for (const name of required) if (!bones[name]) throw new Error('Missing joint ' + name);

  root.updateMatrixWorld(true);
  const pelvisPosition = bones.pelvis.position.clone();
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
  const hands = sides.map(([s, sign]) => hangingHand(bones, bind, s, sign));
  const collars = sides.map(([s, sign]) => ({
    side: s, sign, axis: bind['upperarm_' + s].p.clone().sub(bind['clavicle_' + s].p).normalize(),
  }));
  const armBones = sides.flatMap(([s]) => ['upperarm_', 'upperarm_half_', 'lowerarm_', 'hand_'].map(n => bones[n + s])).filter(Boolean);
  let world = new Quaternion(), hanging = null;

  function place(name, frame) {
    const bone = bones[name];
    bone.quaternion.copy(worldRotation(bone.parent).invert()).multiply(world).multiply(frame).multiply(bind[name].q).normalize();
    finite(bone.quaternion.lengthSq(), 'rotation for ' + name);
    bone.updateWorldMatrix(false, false);
  }

  function placeHead(chest, head) {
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
    if (!gaze || !(aim || eyes)) return {};
    const weight = aim ? aim.weight ?? (eyes ? 0 : 1) : 0;
    return { gaze: weight ? gaze.lookAt(aim.target, { angles: eyes, weight }) : gaze.setAngles(eyes ?? {}) };
  }

  function apply(entry) {
    const { x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0 } = entry.root ?? {};
    for (const value of [x, y, z, yaw, pitch, roll]) finite(value, 'root value');
    const scale = positive(entry.scale ?? nativeHeight / referenceHeight, 'pose scale') * heightScale;
    const height = referenceHeight * scale;
    // A previous absolute solver may have translated the pelvis. Restore
    // the bind origin before fitting the new pose and its garments.
    bones.pelvis.position.copy(pelvisPosition);
    for (const [name, bone] of Object.entries(bones)) bone.quaternion.copy(bind[name].local);
    world = chain(turn(Y, yaw), rx(pitch), ry(roll));
    root.quaternion.copy(world);
    root.scale.setScalar(height / nativeHeight);
    root.position.set(x, y + referenceHipHeight * scale, z)
      .sub(hip.clone().multiplyScalar(root.scale.x).applyQuaternion(world));
    root.updateMatrixWorld(true);
    const hips = trunk(entry.joints?.pelvis);
    if (entry.joints?.pelvis) place('pelvis', hips);

    // Reserve explicitly controlled limbs for the caller.
    const upright = contactSurfaces.has(figure.skeleton) && entry.base !== 'kneel' && entry.base !== 'floor_sit';
    const joints = { ...entry.joints }, free = { up: Y.clone().applyQuaternion(world), posed: true };
    for (const [s] of sides) {
      const name = s === 'l' ? 'left' : 'right', idle = !joints['shoulder_' + s] && !joints['elbow_' + s] && !joints['wrist_' + s];
      free[name] = upright && idle;
      // Kneeling arms rest at zero controls, so a beat starts there.
      if (idle && !upright) Object.assign(joints, entry.armOffset?.[name]);
    }
    const { chest, head, ...frames } = bodyFrames(joints);
    sides.forEach(([s, sign], i) => {
      const name = s === 'l' ? 'left' : 'right';
      if (!free[name]) return;
      Object.assign(frames, hangingArm(chest, s, sign, entry.armOffset?.[name]));
      for (const [bone, q] of hands[i]) bone.quaternion.copy(q);
    });
    // `bend` leans the lower spine to one side while the chest stays as it is.
    const { bend = 0 } = joints.spine ?? {};
    for (const [name, share] of Object.entries(trunkShares)) place(name, blend(hips, chest, share).premultiply(rz(-1.5 * bend * (1 - share))));
    for (const { side, sign, axis } of collars) {
      const shrug = joints['clavicle_' + side]?.lift ?? 0;
      place('clavicle_' + side, chain(chest, rz(sign * shrug), collarTurn(chest, frames['upperarm_' + side], side, sign, axis)));
    }
    for (const [name, frame] of Object.entries(frames)) place(name, frame);
    placeHead(chest, head);
    driveHelpers();
    hanging = null;
    if (free.left || free.right) {
      hanging = { free, seated: Boolean(entry.seat), offset: entry.armOffset ?? {}, chest, arms: armBones.map(b => b.quaternion.clone()) };
      sampleClothes(figure.skeleton);
      restArms();
    }
    root.updateMatrixWorld(true);
    return { height };
  }

  // A beat of the hands starts from where they rest.
  function liftArm(s, { ['shoulder_' + s]: shoulder, ['elbow_' + s]: elbow, ['wrist_' + s]: wrist = {} }) {
    const { chest } = hanging, sign = s === 'l' ? 1 : -1, facing = world.clone().invert();
    const [upperarm, lowerarm, hand] = ['upperarm_', 'lowerarm_', 'hand_'].map(name =>
      facing.clone().multiply(worldRotation(bones[name + s])).multiply(bind[name + s].q.clone().invert()));
    const up = chain(chest, ball(shoulder, sign), chest.clone().invert(), upperarm);
    const low = chain(up, rx(-(elbow?.flex ?? 0)), upperarm.clone().invert(), lowerarm);
    place('upperarm_' + s, up);
    place('lowerarm_' + s, low);
    place('hand_' + s, chain(low, rz((wrist.abduct ?? 0) * sign), rx(-(wrist.flex ?? 0)), ry((wrist.twist ?? 0) * sign), lowerarm.clone().invert(), hand));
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
    if (!hanging) return;
    const level = drapeClothes();
    if (sampleClothes(figure.skeleton, level) < 1e-6 && !hanging.seated) return;
    armBones.forEach((b, i) => b.quaternion.copy(hanging.arms[i]));
    root.updateMatrixWorld(true);
    driveHelpers();
    const { free, seated, offset } = hanging;
    if (seated) for (const side of restHands(figure.skeleton, ['left', 'right'].filter(side => free[side]), level)) {
      free[side] = false;
      if (offset[side]) liftArm(side[0], offset[side]);
    }
    restArms();
    root.updateMatrixWorld(true);
  }

  const shared = shareArms(bones, apply, settleArms);
  function setPose(entry, level) {
    const controls = figure.updateControls?.(entry, level);
    // The seat bears trousers as it presses them.
    const worn = entry.seat && motionStates.get(figure);
    const state = groundPose(figure, worn ? pose => {
      const applied = shared.apply(pose);
      worn.sit();
      return applied;
    } : shared.apply, entry, options);
    if (worn) worn.sit(false);
    return { ...state, ...look(entry), ...controls };
  }
  return Object.assign(setPose, { settleArms: shared.settleArms });
}
