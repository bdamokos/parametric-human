// How far the lowest point of a shoe is above the ground, from the foot a
// solver reports. Negative when the shoe is in it. Ground that stands more than
// 7 cm above the foot is a riser beside it.
import { Vector3 } from 'three';
import { rollPoint } from '../../src/shared/sole-profile.mjs';
import { face, rigFor } from '../../src/solvers/locomotion-rig.mjs';

export function soleGap({ skeleton }, side, foot, ground) {
  const turn = face(foot.yaw), p = new Vector3();
  if (foot.lay) turn.multiply(foot.lay);
  let gap = Infinity;
  for (const q of rigFor(skeleton)[side].under.points) {
    p.set(...rollPoint(q, foot.pitch, foot.toeBend)).applyQuaternion(turn).add(foot.ankle);
    gap = Math.min(gap, p.y - ground.height(p.x, p.z));
  }
  return gap;
}
