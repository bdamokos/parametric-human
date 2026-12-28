// The roll of a raised arm is shared out along its shaft. Where a stitch hangs
// between two joints that turn about the same axis by different angles, their
// average lies closer to that axis than either. Give the sleeve that width back
// in the cut, so that it stays round the arm in any reach. On a sleeve that is cut
// wide a closed elbow `holds` the cloth of its crook, which then has made the
// whole roll above it.
import { MathUtils, Vector3 } from 'three';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';

const { lerp, smoothstep } = MathUtils;
const { cos, sin, sqrt, atan2, min } = Math;
const MOST = 1.45;

export function rollRoom({ skeleton }, mesh, { cut = mesh.geometry.attributes.position.array.slice(), holds = false } = {}) {
  const { position, normal, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
  const { bones, boneInverses } = skeleton, index = name => bones.findIndex(b => b.name === name);
  const girdle = shoulderGirdle(skeleton), p = new Vector3(), q = new Vector3(), shoulder = new Vector3(), along = new Vector3();
  const at = (out, b) => out.setFromMatrixPosition(boneInverses[b].clone().invert());
  const arms = ['l', 'r'].flatMap(side => {
    const { rolls, axis, sign } = girdle.sides[side], turning = rolls.map(r => index(r.bone.name)), upper = index('upperarm_' + side);
    if (turning.length < 2) return [];
    at(shoulder, upper);
    at(along, index('lowerarm_' + side)).sub(shoulder);
    const length = along.length(), ids = [], shares = [], fade = [], crook = [];
    along.divideScalar(length);
    for (let i = 0; i < position.count; i++) {
      if (cut[3 * i] * sign <= 0) continue;
      const share = [0, 0, 0];
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const k = joints[j] === upper ? 2 : turning.indexOf(joints[j]);
        if (k >= 0) share[k] += weights[j];
      }
      const sum = share[0] + share[1] + share[2];
      if (sum < .1 || Math.max(...share) > .999) continue;
      const station = p.fromArray(cut, 3 * i).sub(shoulder).dot(along) / length;
      // The shoulder lays the cloth over the cap by itself.
      const much = smoothstep(sum, .4, .9) * smoothstep(station, .24, .48);
      if (!much && station < .04) continue;
      ids.push(i);
      shares.push(...share.map(w => w / sum));
      fade.push(much);
      // The crease of the elbow lies ahead, the seam under the arm behind.
      const ahead = smoothstep(p.addScaledVector(along, -p.dot(along)).normalize().z, -1, .3);
      crook.push(smoothstep(station, lerp(.40, .285, ahead), lerp(.65, .465, ahead)));
    }
    return ids.length ? [{ limbs: ['lowerarm_', 'hand_'].map(name => bones[index(name + side)]), rolls, axis, along: along.clone(), shoulder: shoulder.clone(), ids: Uint32Array.from(ids), shares: Float32Array.from(shares), fade: Float32Array.from(fade), crook: Float32Array.from(crook), kept: new Float32Array(3 * ids.length), lit: new Float32Array(3 * ids.length), turns: new Float32Array(2 * ids.length), place: new Map(ids.map((i, n) => [i, n])), side, worn: false }] : [];
  });
  const angle = ({ quaternion: { x, y, z, w } }, axis) => 2 * atan2(x * axis.x + y * axis.y + z * axis.z, w);
  // How far the elbow is closed, in degrees.
  const bend = ([elbow, hand]) => p.copy(elbow.position).angleTo(q.copy(hand.position).applyQuaternion(elbow.quaternion)) * MathUtils.RAD2DEG;
  return {
    hang() {
      const a = position.array, l = normal.array;
      for (const arm of arms) {
        const { limbs, rolls, axis, along, shoulder, ids, shares, fade, crook, kept, lit, turns } = arm;
        const [one, two] = rolls.map(r => angle(r.bone, axis));
        arm.worn = Math.abs(one) >= .02;
        if (!arm.worn) continue;
        const held = holds ? smoothstep(bend(limbs), 60, 120) : 0;
        const c1 = cos(one), s1 = sin(one), c2 = cos(two), s2 = sin(two);
        for (let n = 0; n < ids.length; n++) {
          const k = 3 * ids[n], e = 3 * n;
          kept[e] = a[k]; kept[e + 1] = a[k + 1]; kept[e + 2] = a[k + 2];
          const x = shares[e] * c1 + shares[e + 1] * c2 + shares[e + 2], y = shares[e] * s1 + shares[e + 1] * s2;
          const whole = held * crook[n], wider = 1 + Math.max(fade[n], whole) * (min(MOST, 1 / sqrt(x * x + y * y)) - 1), back = -whole * atan2(y, x);
          const c = wider * cos(back) - 1, d = wider * sin(back);
          turns[2 * n] = c; turns[2 * n + 1] = d;
          const u = a[k] - shoulder.x, v = a[k + 1] - shoulder.y, w = a[k + 2] - shoulder.z, t = u * along.x + v * along.y + w * along.z;
          const r = u - t * along.x, f = v - t * along.y, g = w - t * along.z;
          a[k] += c * r + d * (along.y * g - along.z * f); a[k + 1] += c * f + d * (along.z * r - along.x * g); a[k + 2] += c * g + d * (along.x * f - along.y * r);
          lit[e] = l[k]; lit[e + 1] = l[k + 1]; lit[e + 2] = l[k + 2];
          if (back) p.fromArray(l, k).applyAxisAngle(along, back).toArray(l, k);
        }
        position.needsUpdate = normal.needsUpdate = true;
      }
    },
    // Folds that are laid on this cloth afterwards, six numbers for each stitch
    // as shifts and turns of the normal, go the way of the cloth.
    fold(side, ids, folds) {
      const arm = arms.find(arm => arm.side === side);
      if (!arm?.worn) return;
      const { along: { x, y, z }, turns, place } = arm;
      for (let j = 0; j < ids.length; j++) {
        const n = place.get(ids[j]);
        if (n === undefined) continue;
        const c = turns[2 * n], d = turns[2 * n + 1];
        for (const o of [6 * j, 6 * j + 3]) {
          const u = folds[o], v = folds[o + 1], w = folds[o + 2], t = u * x + v * y + w * z, r = u - t * x, f = v - t * y, g = w - t * z;
          folds[o] += c * r + d * (y * g - z * f); folds[o + 1] += c * f + d * (z * r - x * g); folds[o + 2] += c * g + d * (x * f - y * r);
        }
      }
    },
    release() {
      const a = position.array, l = normal.array;
      for (const arm of arms) if (arm.worn) {
        const { ids, kept, lit } = arm;
        for (let n = 0; n < ids.length; n++) { const k = 3 * ids[n], e = 3 * n; a[k] = kept[e]; a[k + 1] = kept[e + 1]; a[k + 2] = kept[e + 2]; l[k] = lit[e]; l[k + 1] = lit[e + 1]; l[k + 2] = lit[e + 2]; }
        arm.worn = false;
        position.needsUpdate = normal.needsUpdate = true;
      }
    },
  };
}
