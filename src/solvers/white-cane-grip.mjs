import { Matrix4, Quaternion, Vector3 } from 'three';
import { handSkin } from '../shared/hand-contact.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { solveFingerGrasp, solveHandChain } from './hand-ik.mjs';

// The handle lies diagonally across the roots of the fingers, with its cap
// on the thumb side. The same cylinder stays in the same part of the palm.
const slant = .54, alongAxis = Math.cos(slant), downPalm = Math.sin(slant);
const v = () => new Vector3();

export function caneGrip(skeleton, side, scale, radius) {
  const model = handModel(skeleton, side), { hand, sign, palm, bind } = model;
  if (!palm.along) throw new TypeError('Expected an adult hand with articulated fingers');
  const across = palm.along.clone().cross(palm.normal);
  const axis = across.clone().multiplyScalar(-sign * alongAxis).addScaledVector(palm.along, -downPalm);
  const cross = axis.clone().cross(palm.normal);
  const along = .88 * bind.middle_01.p.length() * scale;
  const centre = palm.along.clone().multiplyScalar(along);
  const skin = handSkin(skeleton, side), point = v();
  let depth = -Infinity;
  for (const i of skin?.members.at(-1) ?? []) {
    point.fromArray(skin.rest, 3 * i).multiplyScalar(scale).sub(centre);
    const offset = point.dot(cross);
    if (Math.abs(offset) < radius && Math.abs(point.dot(axis)) < .063) {
      depth = Math.max(depth, point.dot(palm.normal) + Math.sqrt(radius ** 2 - offset ** 2));
    }
  }
  if (!Number.isFinite(depth)) depth = radius + .013 * scale;
  const offset = centre.addScaledVector(palm.normal, depth).divideScalar(scale);
  const grasp = { type: 'cylinder', radius, bar: { at: [0, depth, along], axis: [-sign * alongAxis, 0, -downPalm] } };
  const girdle = shoulderGirdle(skeleton);

  function hold(grip, tip, forward, elbowPole) {
    const up = grip.clone().sub(tip).normalize();
    const inPlane = forward.clone().projectOnPlane(up).normalize();
    const fingerDir = inPlane.clone().multiplyScalar(alongAxis).addScaledVector(up, -downPalm);
    const palmNormal = inPlane.cross(up).multiplyScalar(sign);
    const wrist = grip.clone().addScaledVector(fingerDir, -along).addScaledVector(palmNormal, -depth);
    const target = { position: wrist, fingerDir, palmNormal, elbowPole };
    const options = { spine: false };
    // Keep the preferred elbow throughout the sweep unless a joint limit
    // would move the grip. Then let the elbow swivel to clear the limit.
    let arm = solveHandChain(skeleton, side, { ...target, elbowFixed: true }, options);
    if (!arm.reached) arm = solveHandChain(skeleton, side, target, options);
    solveFingerGrasp(skeleton, side, grasp);
    girdle.drive(side);
    const held = hand.localToWorld(offset.clone()), shaft = axis.clone().applyQuaternion(arm.quaternion);
    const roll = arm.palmNormal;
    const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(shaft.clone().cross(roll), shaft, roll));
    return { position: held, quaternion: turn, shaft, arm };
  }
  return { hold };
}
