// Free arms only. Work in the ribcage frame so a turn, a change of
// stature or a translated parent doesn't change the fitted clearance.
import { MathUtils, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { contactSurfaces } from './cloth.mjs';

const profiles = new WeakMap();
const down = new Vector3(0, -1, 0);
const bind = (skeleton, bone) => skeleton.boneInverses[skeleton.bones.indexOf(bone)].clone().invert();

function sideProfile(skeleton, side, sign) {
  const upper = skeleton.getBoneByName('upperarm_' + side), lower = skeleton.getBoneByName('lowerarm_' + side);
  const position = b => new Vector3().setFromMatrixPosition(bind(skeleton, b));
  const shoulder = position(upper), elbow = position(lower), hand = position(skeleton.getBoneByName('hand_' + side));
  const a = elbow.clone().sub(shoulder), b = hand.sub(elbow);
  const length = a.length();
  const bisect = a.clone().normalize().add(b.clone().normalize());
  const straighten = axis => new Quaternion().setFromUnitVectors(axis.normalize(), down);
  const half = skeleton.getBoneByName('upperarm_half_' + side);
  return { upper, lower, half, sign, shoulder, length, arm: new Map(), trunk: new Map(),
    elbow, bisect, first: straighten(a), second: straighten(b) };
}

// Keep the inner edge of the arm and outer edge of the trunk in narrow
// strips. Select once in fitted bind space, independent of the first pose.
// Coat tails count here even when excluded from seat and floor contact.
function calibrate(skeleton, surfaces) {
  const left = sideProfile(skeleton, 'l', 1), right = sideProfile(skeleton, 'r', -1);
  const limb = skeleton.bones.map(b => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name));
  const half = skeleton.bones.map(b => b.name.startsWith('upperarm_half_'));
  const p = new Vector3(), q = new Vector3();
  for (const mesh of surfaces) {
    if (mesh.skeleton !== skeleton || (mesh.userData.contact === false && !mesh.material.name?.startsWith('Garment_'))) continue;
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry;
    // Subdivision adds curved midpoints between the original landmarks.
    // Changing the rendering tier must leave the pose unchanged.
    const count = mesh.geometry.userData.sourceVertexCount ?? position.count;
    const used = new Uint8Array(count);
    if (index) for (const i of index.array) if (i < count) used[i] = 1;
    for (let i = 0; i < count; i++) {
      if (index && !used[i]) continue;
      let arm = 0, helper = 0;
      for (let j = 0; j < 4; j++) {
        const bone = skinIndex.getComponent(i, j), weight = skinWeight.getComponent(i, j);
        if (limb[bone]) arm += weight;
        if (half[bone]) helper += weight;
      }
      if (arm > .1 && arm < .80) continue; // continuous fabric or skin across the armhole
      Mesh.prototype.getVertexPosition.call(mesh, i, p);
      q.copy(p).applyMatrix4(mesh.bindMatrix);
      const side = q.x > 0 ? left : right;
      const { shoulder, elbow, length, sign } = side;
      const onArm = arm > .5;
      if (onArm) {
        q.sub(elbow);
        q.applyQuaternion(q.dot(side.bisect) < 0 ? side.first : side.second);
        q.y -= length;
      } else {
        q.sub(shoulder);
        if (sign * q.x < -.10) continue;
      }
      if (-q.y < length * (onArm ? .37 : .28) || -q.y > 3 * length) continue;
      const edge = onArm ? side.arm : side.trunk;
      const key = Math.floor(q.y / .012) * 100 + Math.round(q.z / .035);
      const reach = q.x * sign * (onArm ? -1 : 1);
      if (reach <= (edge.get(key)?.reach ?? -Infinity)) continue;
      // The helper rotates half as far as the upper arm.
      edge.set(key, { mesh, i, reach, mobility: arm - .5 * helper, bindPoint: p.clone(), point: new Vector3() });
    }
  }
  for (const side of [left, right]) {
    side.arm = [...side.arm.values()];
    side.trunk = [...side.trunk.values()];
  }
  const chest = skeleton.getBoneByName('spine_03');
  const profile = { left, right, chest, inverse: skeleton.boneInverses[skeleton.bones.indexOf(chest)] };
  profiles.set(skeleton, profile);
  return profile;
}

function skin(points, frame, sign) {
  for (const { mesh, i, bindPoint, point } of points) {
    mesh.applyBoneTransform(i, point.copy(bindPoint)).applyMatrix4(mesh.matrixWorld).applyMatrix4(frame);
    point.x *= sign;
  }
}

// A smooth falloff in height and depth lets contact slide from one
// strip to the next, and releases a swinging arm as it passes the hip.
function boundary(trunk, y, z) {
  let x = -Infinity;
  for (const { point } of trunk) {
    const dy = y - point.y, dz = z - point.z;
    x = Math.max(x, point.x - dy * dy / .065 - dz * dz / 1.25);
  }
  return x + .006;
}

function turn(bone, axis, radians) {
  const local = axis.clone().applyQuaternion(bone.parent.getWorldQuaternion(new Quaternion()).invert());
  bone.quaternion.premultiply(new Quaternion().setFromAxisAngle(local, radians)).normalize();
  bone.updateWorldMatrix(false, true);
}

// Round the transition between nearby contacts over about one degree.
// A hard switch here can jerk the wrist when a cuff passes the hip.
function blendMax(a, b) {
  const width = .018, d = Math.max(0, width - Math.abs(a - b));
  return Math.max(a, b) + d * d / (4 * width);
}

function clear({ upper, lower, half, arm, trunk, sign, length }, frame, forward) {
  const origin = new Vector3().setFromMatrixPosition(upper.matrixWorld);
  const local = frame.clone().multiply(new Matrix4().makeTranslation(origin.negate()));
  const elbow = new Vector3().setFromMatrixPosition(lower.matrixWorld).applyMatrix4(local);
  const gain = MathUtils.smoothstep(-elbow.y / length, .55, .81);
  if (!gain) return 0;
  skin(arm, local, sign);
  skin(trunk, local, sign);
  let angle = 0, distal = 0;
  for (const sample of arm) {
    const p = sample.point, r = Math.hypot(p.x, p.y);
    const x = boundary(trunk, p.y, p.z);
    // At fixed depth the sample follows a circle around the shoulder.
    // Compare its current angle to the angle at the lateral boundary.
    const target = Math.asin(MathUtils.clamp(x / Math.max(r, 1e-6), -1, 1));
    sample.need = (target - Math.atan2(p.x, -p.y)) / sample.mobility;
    sample.lever = p.y < elbow.y ? 1 - elbow.y / p.y : 0;
    angle = blendMax(angle, sample.need);
    distal = blendMax(distal, sample.need - .30 * Math.max(0, .55 - sample.lever));
  }
  if (!angle) return 0;
  // The hand has roughly half its reach below the elbow. Ease the
  // forearm back only when the upper sleeve needs extra room. Recheck
  // every strip with its own lever so the return clears the waist too.
  const tuck = Math.min(.25, angle, 1.6 * (angle - distal));
  angle = 0;
  for (const { need, lever } of arm) angle = blendMax(angle, need + tuck * lever);
  angle = Math.min(angle, .42) * gain;
  turn(upper, forward, sign * angle);
  if (half) turn(half, forward, sign * angle * .5);
  if (tuck) turn(lower, forward, -sign * tuck * gain);
  return angle;
}

export function solveArmClearance(skeleton, enabled = {}) {
  const surfaces = contactSurfaces.get(skeleton), result = { left: 0, right: 0 };
  if (!surfaces || enabled === false || (enabled.left === false && enabled.right === false)) return result;
  const profile = profiles.get(skeleton) ?? calibrate(skeleton, surfaces);
  const { chest, inverse } = profile;
  skeleton.getBoneByName('pelvis').updateWorldMatrix(true, true);
  const frame = chest.matrixWorld.clone().multiply(inverse);
  const forward = new Vector3(0, 0, 1).transformDirection(frame);
  frame.setPosition(0, 0, 0).invert();
  for (const side of ['left', 'right']) {
    if (enabled[side] !== false) result[side] = clear(profile[side], frame, forward);
  }
  return result;
}
