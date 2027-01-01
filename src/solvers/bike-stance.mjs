// What the ways onto a bicycle share: the pose they begin in, movements between two
// poses, and how low the hips have to be. Seconds, leg lengths, radians but degrees in lists.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { leaning } from './bike-pose.mjs';
import { frameOfWalk, planFootsteps } from './footstep-pose.mjs';
import { sides } from './locomotion-rig.mjs';
import { track } from './motion-track.mjs';
import { above } from './push-plan.mjs';
import { table } from './rolling.mjs';

// The same turn for somebody on the other side.
export const flip = q => new Quaternion(q.x, -q.y, -q.z, q.w);
// Through a list of keys, with the first and the last value given.
export const ends = (list, first, final) => track(list.map(([t, value], i) => [t, i ? i === list.length - 1 ? final : value : first]));
export const turns = (list, first, final) => { let before; const at = track(list.map(([t, value], i) => { const q = i === list.length - 1 ? final.clone() : i ? leaning(value) : first.clone(); if (before && q.dot(before) < 0) q.set(-q.x, -q.y, -q.z, -q.w); before = q; return [t, q.toArray()]; })); return t => new Quaternion(...at(t)).normalize(); };

// Somebody who stands still at the origin, as a walk begins and ends.
export function standing(rig) {
  const { skeleton } = rig.pelvis, walk = planFootsteps({ skeleton, startPos: { x: 0, z: 0 }, startYaw: 0, targetPos: { x: 0, z: 1 }, targetYaw: 0, armSwing: false }), { center, orient, feet } = frameOfWalk(skeleton, walk, 0);
  return { center: rig.left.offset.clone().lerp(rig.right.offset, .5).applyQuaternion(orient).add(center), turn: orient, feet };
}

// Up along a shin, with the knee to the front.
export function basis(up, front) {
  const z = front.clone().projectOnPlane(up).normalize(), x = up.clone().cross(z);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, up, z));
}

// How far the hips come down so that both legs reach, looked at ahead of time. `look`
// gives the foot of a side at a moment.
export function lowering(rig, length, look, wide = 3) {
  const step = 1 / 60, list = [];
  for (let t = 0; t < length + step; t += step) {
    const foot = look(t);
    list.push(Math.max(0, ...sides.map(side => {
      const { ankle, hip } = foot(side), leg = rig[side];
      return hip.y - ankle.y - Math.sqrt(Math.max(.01, (.992 * (leg.a + leg.b)) ** 2 - (hip.x - ankle.x) ** 2 - (hip.z - ankle.z) ** 2));
    })));
  }
  return table(above(list, wide), step);
}
