import { Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { DOWN, X, Y, Z } from '../math.mjs';
import { collarTurn } from '../pose-bridge.mjs';

const { atan2, acos, sin, cos, min, max, hypot, round, PI } = Math;
const DEG = PI / 180;
// The chart of arm directions is centred ahead of the shoulder and outwards,
// so that its one bad point lies inside the chest.
const middle = sign => new Vector3(.62 * sign, .10, .78).normalize();

// The turn of an upper arm against the chest as three coordinates in degrees:
// two for its direction and one about its own axis. frames gives the skinning
// transform of each shoulder joint for such a turn, as the pose bridge sets it.
export function shoulderPose({ bones, skeleton }, side) {
  const sign = side === 'l' ? 1 : -1, id = name => skeleton.bones.indexOf(bones[name]);
  const bind = name => skeleton.boneInverses[id(name)].clone().invert();
  const at = name => new Vector3().setFromMatrixPosition(bind(name));
  const joint = at('upperarm_' + side), collar = at('clavicle_' + side);
  const along = at('lowerarm_' + side).sub(joint).normalize(), axis = joint.clone().sub(collar).normalize();
  const centre = middle(sign), right = new Vector3().crossVectors(Y, centre).normalize(), over = centre.clone().cross(right);
  const base = new Quaternion().setFromUnitVectors(along, centre), hang = new Quaternion().setFromUnitVectors(along, DOWN);
  const helper = contract.skeleton.helpers['upperarm_half_' + side], half = helper && bones['upperarm_half_' + side];
  const clavicle = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(bind('clavicle_' + side)));
  const lean = Y.clone().applyQuaternion(clavicle);
  const chest = id('spine_03'), arm = id('upperarm_' + side);
  const m = new Matrix4(), n = new Matrix4(), turn = new Quaternion(), swing = new Quaternion(), d = new Vector3();
  const deform = (b, out) => out.multiplyMatrices(skeleton.bones[b].matrixWorld, skeleton.boneInverses[b]);

  // Rounded, so that a figure folds its cloth alike wherever it stands.
  function place(turn, out) {
    d.copy(along).applyQuaternion(turn);
    const away = acos(min(1, max(-1, d.dot(centre)))), x = d.dot(right), y = d.dot(over), l = hypot(x, y) || 1;
    swing.setFromUnitVectors(centre, d).multiply(base).invert().multiply(turn);
    const twist = 2 * atan2(swing.x * along.x + swing.y * along.y + swing.z * along.z, swing.w) / DEG;
    out[0] = away * x / l / DEG;
    out[1] = away * y / l / DEG;
    out[2] = twist - 360 * Math.floor(twist / 360);
    for (let k = 0; k < 3; k++) out[k] = round(1e3 * out[k]) / 1e3;
    return out;
  }

  return {
    side, joint, along,
    // Where the arm of the pattern lies, and where it is now.
    start: place(new Quaternion(), [0, 0, 0]),
    read: out => place(turn.setFromRotationMatrix(n.extractRotation(deform(chest, m).invert().multiply(deform(arm, n)))), out),
    // The same for an arm raised to the front and to the side, in degrees.
    lifted: (raise, abduct) => place(new Quaternion().setFromAxisAngle(Z, sign * abduct * DEG).multiply(swing.setFromAxisAngle(X, -raise * DEG)).multiply(hang), [0, 0, 0]),
    // The turn of the arm out of the pattern for such coordinates.
    turn([x, y, twist]) {
      const away = min(178, hypot(x, y)) * DEG, l = hypot(x, y) || 1;
      const direction = centre.clone().multiplyScalar(cos(away)).addScaledVector(right, sin(away) * x / l).addScaledVector(over, sin(away) * y / l);
      return new Quaternion().setFromUnitVectors(centre, direction).multiply(base).multiply(new Quaternion().setFromAxisAngle(along, twist * DEG));
    },
    // Rotation and translation of every joint that moves against the chest.
    frames(turn) {
      const collared = collarTurn(new Quaternion(), turn.clone().multiply(hang.clone().invert()), side, sign, axis);
      const out = new Map(), at = joint.clone().sub(collar).applyQuaternion(collared).add(collar);
      const set = (name, q, pivot, to) => {
        const b = id(name);
        if (b < 0) return;
        const e = new Matrix4().makeRotationFromQuaternion(q).elements, p = pivot.clone().applyQuaternion(q);
        out.set(b, [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10], to.x - p.x, to.y - p.y, to.z - p.z]);
      };
      set('clavicle_' + side, collared, collar, collar);
      for (const name of skeleton.bones.map(b => b.name)) if (name.endsWith('_' + side) && /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(name)) set(name, turn, joint, at);
      if (half) {
        const part = collared.clone().invert().multiply(turn), share = part.w - sign * (part.x * lean.x + part.y * lean.y + part.z * lean.z) < 0 ? -1 : 1;
        part.w += share;
        set(half.name, collared.clone().multiply(part.normalize()), joint, at);
      }
      return out;
    },
  };
}
