import { Quaternion, Vector3 } from 'three';
import { X, Y, Z, sides, rotation, rigFor as limbs, setWorld } from '../shared/limb-rig.mjs';
import { clamp } from './footstep-plan.mjs';
import { plainSole } from './ground.mjs';

export { X, Y, Z, sides, rotation, setWorld, carryArm } from '../shared/limb-rig.mjs';
export const face = yaw => rotation(Y, -yaw);
const down = new Vector3(0, -1, 0);

// Feet without skin to measure walk on a plain sole.
export function rigFor(skeleton) {
  const rig = limbs(skeleton);
  for (const side of sides) {
    const leg = rig[side];
    leg.under ??= leg.sole ?? plainSole(leg.a + leg.b, { height: leg.height, ball: leg.ball.z });
  }
  return rig;
}

export function legGeometry(leg, { hip, ankle, yaw: footYaw, lift = 0 }, yaw) {
  const axis = ankle.clone().sub(hip), d = axis.length();
  axis.divideScalar(d);
  const along = (d * d + leg.a ** 2 - leg.b ** 2) / (2 * d);
  const across = Math.sqrt(Math.max(0, leg.a ** 2 - along ** 2));
  const facing = face(yaw + .55 * (footYaw - yaw));
  // `lift` tips the knee upwards, for a leg that is held out level.
  const pole = Z.clone().applyQuaternion(facing).addScaledVector(down, -lift).projectOnPlane(axis).normalize();
  const knee = hip.clone().addScaledVector(axis, along).addScaledVector(pole, across);
  return { d, facing, knee };
}

export function poseLeg(leg, foot, yaw) {
  const { hip, ankle, pitch, toeBend } = foot, { d, facing, knee } = legGeometry(leg, foot, yaw);
  function aim(link, from, to) {
    const local = to.clone().sub(from).normalize().applyQuaternion(facing.clone().invert());
    setWorld(link, facing.clone().multiply(new Quaternion().setFromUnitVectors(down, local)));
  }
  aim(leg.hip, hip, knee);
  aim(leg.knee, knee, ankle);
  const flat = face(foot.yaw);
  if (foot.lay) flat.multiply(foot.lay);
  setWorld(leg.foot, flat.clone().multiply(rotation(X, -pitch)));
  setWorld(leg.toe, flat.multiply(rotation(X, -pitch - toeBend)));
  foot.knee = knee;
  foot.kneeFlex = Math.acos(clamp((d * d - leg.a ** 2 - leg.b ** 2) / (2 * leg.a * leg.b), -1, 1));
}
