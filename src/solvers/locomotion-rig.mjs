import { Quaternion, Vector3 } from 'three';
import { X, Y, Z, rotation, setWorld } from '../shared/limb-rig.mjs';
import { clamp } from './footstep-plan.mjs';

export { X, Y, Z, sides, rotation, rigFor, setWorld, carryArm } from '../shared/limb-rig.mjs';
export const face = yaw => rotation(Y, -yaw);
const down = new Vector3(0, -1, 0);

export function poseLeg(leg, foot, yaw) {
  const { hip, ankle, pitch, toeBend } = foot;
  const axis = ankle.clone().sub(hip), d = axis.length();
  axis.divideScalar(d);
  const along = (d * d + leg.a ** 2 - leg.b ** 2) / (2 * d);
  const across = Math.sqrt(Math.max(0, leg.a ** 2 - along ** 2));
  const facing = face(yaw + .55 * (foot.yaw - yaw));
  const pole = Z.clone().applyQuaternion(facing).projectOnPlane(axis).normalize();
  const knee = hip.clone().addScaledVector(axis, along).addScaledVector(pole, across);
  function aim(link, from, to) {
    const local = to.clone().sub(from).normalize().applyQuaternion(facing.clone().invert());
    setWorld(link, facing.clone().multiply(new Quaternion().setFromUnitVectors(down, local)));
  }
  aim(leg.hip, hip, knee);
  aim(leg.knee, knee, ankle);
  setWorld(leg.foot, face(foot.yaw).multiply(rotation(X, -pitch)));
  setWorld(leg.toe, face(foot.yaw).multiply(rotation(X, -pitch - toeBend)));
  foot.knee = knee;
  foot.kneeFlex = Math.acos(clamp((d * d - leg.a ** 2 - leg.b ** 2) / (2 * leg.a * leg.b), -1, 1));
}
