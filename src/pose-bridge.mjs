// Apply joint controls to any figure with the contract's joint names. Bone roll
// and the rest pose differ between rigs, so all rotations are relative to the
// bind pose, which is captured once. Create the bridge before moving the root.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { aimAngles, createGazeDriver, gazeOf } from './gaze.mjs';
import { createHelperDriver } from './helpers.mjs';
import { DEG, DOWN, X, Y, Z, finite, positive, turn, worldPoint, worldRotation } from './math.mjs';
import { solveArmClearance } from './shared/arm-clearance.mjs';
import { contactSurfaces } from './shared/cloth.mjs';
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
const identity = new Quaternion();

// Joint controls to rotations in the figure's own frame.
function bodyFrames({ spine = {}, head = {}, neck = {}, ...joints }) {
  const both = key => (head[key] ?? 0) + (neck[key] ?? 0);
  const chest = chain(rx(spine.lean), ry(spine.twist), rz(-(spine.side ?? 0)));
  const frames = { chest, head: chain(chest, rx(both('pitch')), ry(both('yaw')), rz(-both('tilt'))) };
  for (const [s, sign] of sides) {
    const ball = ({ raise = 0, abduct = 0, twist = 0 } = {}) => chain(rz(abduct * sign), rx(-raise), ry(twist * sign));
    const flex = name => joints[name + '_' + s]?.flex ?? 0;
    const { flex: bend = 0, abduct = 0, twist = 0 } = joints['wrist_' + s] ?? {};
    const upperarm = chain(chest, ball(joints['shoulder_' + s]));
    const lowerarm = chain(upperarm, rx(-flex('elbow')));
    const thigh = ball(joints['hip_' + s]);
    const calf = chain(thigh, rx(flex('knee')));
    Object.assign(frames, {
      ['upperarm_' + s]: upperarm,
      ['lowerarm_' + s]: lowerarm,
      ['hand_' + s]: chain(lowerarm, rz(abduct * sign), rx(-bend), ry(twist * sign)),
      ['thigh_' + s]: thigh,
      ['calf_' + s]: calf,
      ['foot_' + s]: chain(calf, rx(flex('ankle'))),
    });
  }
  return frames;
}

// Shoulder-girdle rhythm. The lift fades for an arm swung behind the chest,
// except when it is raised high.
export function clavicleLift(chest, upperarm) {
  const arm = DOWN.clone().applyQuaternion(upperarm).applyQuaternion(chest.clone().invert());
  const elevation = Math.acos(MathUtils.clamp(-arm.y, -1, 1)) / DEG;
  const behind = MathUtils.smoothstep(-arm.z, ...clavicle.behind) * (1 - MathUtils.smoothstep(elevation, ...clavicle.high));
  return MathUtils.clamp((elevation - clavicle.start) * clavicle.share, 0, clavicle.max) * (1 - behind);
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
  const collars = sides.map(([s, sign]) => ({
    side: s, sign, axis: bind['upperarm_' + s].p.clone().sub(bind['clavicle_' + s].p).normalize(),
  }));
  let world = new Quaternion();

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
  function aimHead(chest, { target, headShare }) {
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
    placeHead(chest, head);
  }

  // Aim last, because a contact fit can still move the whole figure.
  function look(entry) {
    const { joints = {}, eyes } = entry, aim = gazeOf(entry);
    if (aim && !joints.head && !joints.neck) aimHead(bodyFrames(joints).chest, aim);
    root.updateMatrixWorld(true);
    if (!gaze) return {};
    if (eyes) return { gaze: gaze.setAngles(eyes) };
    return aim ? { gaze: gaze.lookAt(aim.target) } : {};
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

    // Reserve explicitly controlled limbs for the caller. A slight bend
    // lets the free hand hang below the shoulder in the sagittal plane.
    const standing = contactSurfaces.has(figure.skeleton) && !entry.seat && entry.base !== 'kneel' && entry.base !== 'floor_sit';
    const joints = { ...entry.joints }, free = {};
    for (const [s] of sides) {
      const auto = standing && !joints['shoulder_' + s] && !joints['elbow_' + s] && !joints['wrist_' + s];
      free[s === 'l' ? 'left' : 'right'] = auto;
      if (auto) {
        joints['shoulder_' + s] = { raise: -3 };
        joints['elbow_' + s] = { flex: 8 };
      }
    }
    const { chest, head, ...frames } = bodyFrames(joints);
    for (const [name, share] of Object.entries(trunkShares)) place(name, blend(identity, chest, share));
    for (const { side, sign, axis } of collars) {
      const arm = frames['upperarm_' + side], lift = clavicleLift(chest, arm);
      const direction = DOWN.clone().applyQuaternion(arm).applyQuaternion(chest.clone().invert());
      // The clavicle carries the upper blade in this rig. Ease into its
      // upward rotation and posterior roll as the arm passes the head.
      const overhead = MathUtils.smoothstep(direction.y, .50, .98);
      const rhythm = rhythmFromDirection(direction, side);
      const roll = rhythm.clavicle.posteriorRoll * .28 * overhead;
      const upward = MathUtils.lerp(lift, rhythm.scapula.upwardRotation / DEG, .12 * overhead);
      place('clavicle_' + side, chain(chest, rz(sign * upward), turn(axis, -sign * roll)));
    }
    for (const [name, frame] of Object.entries(frames)) place(name, frame);
    placeHead(chest, head);
    driveHelpers();
    if (free.left || free.right) {
      // Sample the skinned armhole, then follow the corrected swing.
      solveArmClearance(figure.skeleton, free);
      driveHelpers();
    }
    root.updateMatrixWorld(true);
    return { height };
  }

  return function setPose(entry, level) {
    const controls = figure.updateControls?.(entry, level);
    const state = groundPose(figure, apply, entry, options);
    return { ...state, ...look(entry), ...controls };
  };
}
