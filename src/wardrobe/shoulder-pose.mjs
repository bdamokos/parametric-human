import { Matrix4, Quaternion, Vector3 } from 'three';
import { DOWN, Y } from '../math.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';

const { atan2, acos, sin, cos, min, max, hypot, round, PI } = Math;
const DEG = PI / 180;
// The chart of arm directions is centred ahead of the shoulder and outwards,
// so that its one bad point lies inside the chest.
const middle = sign => new Vector3(.62 * sign, .10, .78).normalize();

// The turn of an upper arm against the chest as three coordinates in degrees:
// two for its direction and one about its own axis. frames gives the skinning
// transform of each shoulder joint for such a turn, as the girdle sets it.
export function shoulderPose({ bones, skeleton }, side) {
  const sign = side === 'l' ? 1 : -1, id = name => skeleton.bones.indexOf(bones[name]);
  const bind = name => skeleton.boneInverses[id(name)].clone().invert();
  const at = name => new Vector3().setFromMatrixPosition(bind(name));
  const joint = at('upperarm_' + side), along = at('lowerarm_' + side).sub(joint).normalize();
  const centre = middle(sign), right = new Vector3().crossVectors(Y, centre).normalize(), over = centre.clone().cross(right);
  const base = new Quaternion().setFromUnitVectors(along, centre), hang = new Quaternion().setFromUnitVectors(along, DOWN);
  const girdle = shoulderGirdle(skeleton), joints = skeleton.bones.filter(({ name }) => name.endsWith('_' + side) && /^(clavicle|scapula|upperarm)_/.test(name));
  const rigid = skeleton.bones.filter(({ name }) => name.endsWith('_' + side) && /^(lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(name));
  const chest = id('spine_03'), arm = id('upperarm_' + side);
  const m = new Matrix4(), n = new Matrix4(), turn = new Quaternion(), swing = new Quaternion(), d = new Vector3();
  const deform = (b, out) => out.multiplyMatrices(skeleton.bones[b].matrixWorld, skeleton.boneInverses[b]);

  return {
    joint, along,
    // Rounded, so that a figure folds its cloth alike wherever it stands.
    read(out) {
      turn.setFromRotationMatrix(n.extractRotation(deform(chest, m).invert().multiply(deform(arm, n))));
      d.copy(along).applyQuaternion(turn);
      const away = acos(min(1, max(-1, d.dot(centre)))), x = d.dot(right), y = d.dot(over), l = hypot(x, y) || 1;
      swing.setFromUnitVectors(centre, d).multiply(base).invert().multiply(turn);
      const twist = 2 * atan2(swing.x * along.x + swing.y * along.y + swing.z * along.z, swing.w) / DEG;
      out[0] = away * x / l / DEG;
      out[1] = away * y / l / DEG;
      out[2] = twist - 360 * Math.floor(twist / 360);
      for (let k = 0; k < 3; k++) out[k] = round(1e3 * out[k]) / 1e3;
      return out;
    },
    // Rotation and translation of every joint that moves against the chest.
    frames([x, y, twist]) {
      const away = min(178, hypot(x, y)) * DEG, l = hypot(x, y) || 1;
      const direction = centre.clone().multiplyScalar(cos(away)).addScaledVector(right, sin(away) * x / l).addScaledVector(over, sin(away) * y / l);
      const turn = new Quaternion().setFromUnitVectors(centre, direction).multiply(base)
        .multiply(new Quaternion().setFromAxisAngle(along, twist * DEG));
      const held = joints.map(b => b.quaternion.clone()), out = new Map();
      girdle.pose(side, turn.multiply(hang.clone().invert()), {});
      girdle.drive(side);
      deform(chest, n).invert();
      for (const b of joints) {
        const { elements: e } = deform(skeleton.bones.indexOf(b), m).premultiply(n);
        out.set(skeleton.bones.indexOf(b), [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10], e[12], e[13], e[14]]);
      }
      // The arm stays straight.
      for (const b of rigid) out.set(skeleton.bones.indexOf(b), out.get(arm));
      joints.forEach((b, i) => b.quaternion.copy(held[i]));
      girdle.sides[side].clavicle.updateMatrixWorld(true);
      return out;
    },
  };
}
