import { Quaternion, Vector3 } from 'three';
import { X, Y, Z, face, poseLeg, rigFor, rotation, setWorld, sides } from './locomotion-rig.mjs';
import { clamp, degree, left } from './footstep-plan.mjs';

export const ease = value => {
  const t = clamp(value);
  // Just before 1 the polynomial rounds to a hair above it.
  return Math.min(1, t * t * t * (10 + t * (6 * t - 15)));
};

const world = bone => bone.getWorldQuaternion(new Quaternion());
const frame = link => world(link.b).multiply(link.q.clone().invert());
const position = bone => bone.getWorldPosition(new Vector3());

export function applyTorso(skeleton, { yaw = 0, pitch = 0, roll = 0 }) {
  if (!yaw && !pitch && !roll) return;
  const { spine, neck, head } = rigFor(skeleton);
  const old = spine.map(frame), neckFrame = neck && frame(neck), headFrame = head && frame(head);
  const across = X.clone().applyQuaternion(old[2]), forward = Z.clone().applyQuaternion(old[2]);
  spine.forEach((link, i) => {
    const share = (i + 1) / spine.length;
    const turn = rotation(Y, -share * clamp(yaw, -60 * degree, 60 * degree))
      .multiply(rotation(across, share * clamp(pitch, -.3, .3)))
      .multiply(rotation(forward, share * clamp(roll, -.24, .24)));
    setWorld(link, turn.multiply(old[i]));
  });
  // Carry some shoulder turn into the neck while keeping the eyes on the route.
  if (neck) setWorld(neck, rotation(Y, -.3 * clamp(yaw, -60 * degree, 60 * degree)).multiply(neckFrame));
  if (head) setWorld(head, headFrame);
}

export function applyHead(skeleton, { yaw = 0, pitch = 0 }) {
  if (!yaw && !pitch) return;
  const { spine, neck, head } = rigFor(skeleton);
  if (!neck || !head) return;
  const neckFrame = frame(neck), headFrame = frame(head), chestFrame = frame(spine.at(-1));
  const across = X.clone().applyQuaternion(headFrame), chest = Z.clone().applyQuaternion(chestFrame), look = Z.clone().applyQuaternion(headFrame);
  const off = Math.atan2(look.x * chest.z - look.z * chest.x, look.x * chest.x + look.z * chest.z);
  const swing = clamp(-yaw, -1.14 - off, 1.14 - off);
  const dip = Math.asin(clamp(-look.y, -1, 1)) - Math.asin(clamp(-chest.y, -1, 1));
  const bend = clamp(pitch, -.49 - dip, .65 - dip);
  const turn = share => rotation(Y, share * swing).multiply(rotation(across, share * bend));
  setWorld(neck, turn(.38).multiply(neckFrame));
  setWorld(head, turn(1).multiply(headFrame));
}

export function applyTuck(skeleton, side, value) {
  if (!value) return;
  const rig = rigFor(skeleton), { arm, forearm, hand } = rig[side], chest = frame(rig.spine.at(-1));
  const upper = frame(arm), lower = frame(forearm), wrist = frame(hand);
  const lateral = X.clone().applyQuaternion(chest), along = Z.clone().applyQuaternion(chest);
  const direction = side === 'left' ? 1 : -1;
  const spread = Y.clone().negate().applyQuaternion(upper).dot(lateral) * direction;
  const tuck = rotation(along, -direction * value * clamp(spread - .015, 0, .13));
  // Bring the forearm forward and in while decreasing the exposed arm swing.
  const fold = rotation(lateral, -value * .17).multiply(rotation(along, -direction * value * .075));
  setWorld(arm, tuck.clone().multiply(upper));
  setWorld(forearm, tuck.clone().multiply(fold.clone().multiply(lower)));
  setWorld(hand, tuck.multiply(fold.multiply(wrist)));
}

export function aimHead(skeleton, target, weight) {
  const { head } = rigFor(skeleton);
  if (!head || !weight) return;
  const line = target.clone().sub(position(head.b));
  if (line.lengthSq() < 1e-10) return;
  line.normalize();
  const look = Z.clone().applyQuaternion(frame(head));
  const yaw = Math.atan2(line.x * look.z - line.z * look.x, line.x * look.x + line.z * look.z);
  applyHead(skeleton, { yaw: -weight * yaw, pitch: weight * (Math.asin(look.y) - Math.asin(line.y)) });
}

// Slide the hips over the support without changing any ankle, rocker or toe
// target. Stay inside both of the reach spheres of the original walk frame.
export function shiftPelvis(skeleton, walking, lateral) {
  if (!walking || !lateral) return 0;
  const rig = rigFor(skeleton), axis = left(walking.yaw).multiplyScalar(Math.sign(lateral));
  let distance = Math.min(Math.abs(lateral), .045);
  for (const side of sides) {
    const leg = rig[side], { hip, ankle } = walking.feet[side];
    const delta = hip.clone().sub(ankle), along = delta.dot(axis);
    const reach = Math.max(delta.lengthSq(), (.99999 * (leg.a + leg.b)) ** 2);
    const max = Math.max(0, Math.sqrt(Math.max(0, along * along + reach - delta.lengthSq())) - along);
    distance = Math.min(distance, max);
  }
  if (!distance) return 0;
  const change = axis.multiplyScalar(distance), pelvis = rig.pelvis.b;
  const current = position(pelvis).add(change);
  pelvis.position.copy(pelvis.parent.worldToLocal(current));
  walking.pelvis.add(change);
  for (const side of sides) {
    const foot = walking.feet[side];
    foot.hip.add(change);
    poseLeg(rig[side], foot, walking.yaw);
  }
  return Math.sign(lateral) * distance;
}

// An absolute frame on the route for anchors such as phones and bag handles.
export function routeFrame(pelvis, yaw, offset) {
  return offset.clone().applyQuaternion(face(yaw)).add(pelvis);
}
