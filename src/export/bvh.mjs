// Biovision Hierarchy: the joints and one clip, for motion tools. The rest pose
// is the bind pose of the rig with every joint aligned to the world.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { checkClips } from './clips.mjs';
import { worldPose } from './walk.mjs';

const degrees = 180 / Math.PI, clean = v => (Math.abs(v) < 5e-7 ? 0 : v).toFixed(6);

// Angles for the channel order Z, X, Y: the rotation is Rz Rx Ry.
function zxy(q, before) {
  const e = new Matrix4().makeRotationFromQuaternion(q).elements, sx = Math.max(-1, Math.min(1, e[6])), x = Math.asin(sx);
  const [z, y] = Math.abs(sx) < .9999999 ? [Math.atan2(-e[4], e[5]), Math.atan2(-e[2], e[10])] : [Math.atan2(e[1], e[0]), 0];
  const near = (v, to) => v + 360 * Math.round((to - v) / 360);
  const first = [z, x, y].map(v => v * degrees);
  if (!before) return first;
  // The same rotation has a second set of angles. Take the closer one.
  const second = [first[0] + 180, 180 - first[1], first[2] + 180], distance = angles => angles.reduce((sum, v, i) => sum + Math.abs(near(v, before[i]) - before[i]), 0);
  return (distance(second) < distance(first) ? second : first).map((v, i) => near(v, before[i]));
}

/**
 * Write one clip as BVH text. Lengths are in centimetres unless `unit` says how
 * many of them make a metre. Helper joints and eyes are left out unless
 * `helpers` is true, because motion tools expect a plain body.
 */
export function writeBVH(rig, clip, { unit = 100, helpers = false } = {}) {
  checkClips(rig, [clip]);
  const skip = name => !helpers && (Object.hasOwn(contract.skeleton.helpers, name) || Object.hasOwn(contract.skeleton.gazePivots, name));
  const bind = rig.joints.map(j => new Matrix4().fromArray(j.bind)), place = bind.map(m => new Vector3().setFromMatrixPosition(m)), still = bind.map(m => new Quaternion().setFromRotationMatrix(m).invert());
  // Motion tools start at the hips, so a joint that only carries the pelvis goes.
  const root = Math.max(0, rig.joints.findIndex(j => j.name === 'pelvis'));
  const order = [], lines = ['HIERARCHY'], children = rig.joints.map((_, i) => rig.joints.flatMap((j, k) => (j.parent === i && !skip(j.name) ? [k] : [])));
  const write = (i, depth) => {
    const pad = '\t'.repeat(depth), { name, parent } = rig.joints[i], offset = i === root ? new Vector3() : place[i].clone().sub(place[parent]), triple = v => v.toArray().map(c => clean(c * unit)).join(' ');
    order.push(i);
    lines.push(pad + (i === root ? 'ROOT ' : 'JOINT ') + name, pad + '{', pad + '\tOFFSET ' + triple(offset),
      // A joint that a solver moves needs its position too.
      pad + (moves[i] ? '\tCHANNELS 6 Xposition Yposition Zposition' : '\tCHANNELS 3') + ' Zrotation Xrotation Yrotation');
    for (const k of children[i]) write(k, depth + 1);
    if (!children[i].length) lines.push(pad + '\tEnd Site', pad + '\t{', pad + '\t\tOFFSET ' + triple(tip(i)), pad + '\t}');
    lines.push(pad + '}');
  };
  // The last segment of a chain is as long as the one before, or 2 cm.
  const tip = i => {
    const { name, parent } = rig.joints[i];
    if (name === 'head') return new Vector3(0, .18, 0);
    const along = parent < 0 ? new Vector3() : place[i].clone().sub(place[parent]);
    return along.setLength(Math.min(.02, along.length()) || .02);
  };
  const n = rig.joints.length, frames = clip.times.length, turn = new Quaternion(), above = new Quaternion(), at = new Vector3(), moves = new Uint8Array(n), poses = [];
  for (let f = 0; f < frames; f++) {
    const world = worldPose(rig.joints, rig.joints.map((_, j) => ({ rotation: clip.rotations.subarray(4 * (f * n + j), 4 * (f * n + j) + 4), translation: clip.translations.subarray(3 * (f * n + j), 3 * (f * n + j) + 3) })));
    // Turned away from the bind pose, in world axes.
    const spin = world.map((m, j) => new Quaternion().setFromRotationMatrix(m).multiply(still[j]));
    poses.push(rig.joints.map(({ parent }, j) => {
      at.setFromMatrixPosition(world[j]);
      if (j !== root && parent >= 0) at.sub(new Vector3().setFromMatrixPosition(world[parent])).applyQuaternion(above.copy(spin[parent]).invert());
      const offset = j === root || parent < 0 ? new Vector3() : place[j].clone().sub(place[parent]);
      if (j === root || at.distanceTo(offset) > 1e-4) moves[j] = 1;
      return { position: at.clone(), turn: (j === root || parent < 0 ? turn.copy(spin[j]) : turn.copy(spin[parent]).invert().multiply(spin[j])).clone() };
    }));
  }
  write(root, 0);
  lines.push('MOTION', 'Frames: ' + frames, 'Frame Time: ' + (clip.duration / (frames - 1)).toFixed(8));
  let before = [];
  for (const pose of poses) {
    before = order.map((i, k) => zxy(pose[i].turn, before[k]));
    lines.push(order.flatMap((i, k) => [...(moves[i] ? pose[i].position.toArray().map(v => clean(v * unit)) : []), ...before[k].map(clean)]).join(' '));
  }
  return lines.join('\n') + '\n';
}
