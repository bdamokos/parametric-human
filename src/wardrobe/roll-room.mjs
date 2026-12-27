// The roll of a raised arm is shared out along its shaft. Where a stitch hangs
// between two joints that turn about the same axis by different angles, their
// average lies closer to that axis than either. Give the sleeve that width back
// in the cut, so that it stays round the arm in any reach.
import { MathUtils, Vector3 } from 'three';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';

const { smoothstep } = MathUtils;
const { cos, sin, sqrt, atan2, min } = Math;
const MOST = 1.45;

export function rollRoom({ skeleton }, mesh, cut = mesh.geometry.attributes.position.array.slice()) {
  const { position, skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes;
  const { bones, boneInverses } = skeleton, index = name => bones.findIndex(b => b.name === name);
  const girdle = shoulderGirdle(skeleton), p = new Vector3(), shoulder = new Vector3(), along = new Vector3();
  const at = (out, b) => out.setFromMatrixPosition(boneInverses[b].clone().invert());
  const arms = ['l', 'r'].flatMap(side => {
    const { rolls, axis, sign } = girdle.sides[side], turning = rolls.map(r => index(r.bone.name)), upper = index('upperarm_' + side);
    if (turning.length < 2) return [];
    at(shoulder, upper);
    at(along, index('lowerarm_' + side)).sub(shoulder);
    const length = along.length(), ids = [], shares = [], fade = [];
    along.divideScalar(length);
    for (let i = 0; i < position.count; i++) {
      if (cut[3 * i] * sign <= 0) continue;
      const share = [0, 0, 0];
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const k = joints[j] === upper ? 2 : turning.indexOf(joints[j]);
        if (k >= 0) share[k] += weights[j];
      }
      const sum = share[0] + share[1] + share[2];
      if (sum < .4 || Math.max(...share) > .999) continue;
      const station = p.fromArray(cut, 3 * i).sub(shoulder).dot(along) / length;
      // The shoulder lays the cloth over the cap by itself.
      const much = smoothstep(sum, .4, .9) * smoothstep(station, .24, .48);
      if (!much) continue;
      ids.push(i);
      shares.push(...share.map(w => w / sum));
      fade.push(much);
    }
    return ids.length ? [{ rolls, axis, along: along.clone(), shoulder: shoulder.clone(), ids: Uint32Array.from(ids), shares: Float32Array.from(shares), fade: Float32Array.from(fade), kept: new Float32Array(3 * ids.length), worn: false }] : [];
  });
  const angle = ({ quaternion: { x, y, z, w } }, axis) => 2 * atan2(x * axis.x + y * axis.y + z * axis.z, w);
  return {
    hang() {
      const a = position.array;
      for (const arm of arms) {
        const { rolls, axis, along, shoulder, ids, shares, fade, kept } = arm;
        const [one, two] = rolls.map(r => angle(r.bone, axis));
        if (Math.abs(one) < .02) continue;
        const c1 = cos(one), s1 = sin(one), c2 = cos(two), s2 = sin(two);
        for (let n = 0; n < ids.length; n++) {
          const k = 3 * ids[n], e = 3 * n;
          kept[e] = a[k]; kept[e + 1] = a[k + 1]; kept[e + 2] = a[k + 2];
          const x = shares[e] * c1 + shares[e + 1] * c2 + shares[e + 2], y = shares[e] * s1 + shares[e + 1] * s2;
          const wider = fade[n] * (min(MOST, 1 / sqrt(x * x + y * y)) - 1);
          const u = a[k] - shoulder.x, v = a[k + 1] - shoulder.y, w = a[k + 2] - shoulder.z, t = u * along.x + v * along.y + w * along.z;
          a[k] += wider * (u - t * along.x); a[k + 1] += wider * (v - t * along.y); a[k + 2] += wider * (w - t * along.z);
        }
        arm.worn = true;
        position.needsUpdate = true;
      }
    },
    release() {
      const a = position.array;
      for (const arm of arms) if (arm.worn) {
        const { ids, kept } = arm;
        for (let n = 0; n < ids.length; n++) { const k = 3 * ids[n], e = 3 * n; a[k] = kept[e]; a[k + 1] = kept[e + 1]; a[k + 2] = kept[e + 2]; }
        arm.worn = false;
        position.needsUpdate = true;
      }
    },
  };
}
