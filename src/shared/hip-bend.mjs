// How far the hip joints of a posed figure are bent, read from its joints, so that
// it holds whoever posed them.
import { Matrix4, Vector3 } from 'three';

/** For `skeleton`, a function that gives the bend of each hip in degrees: `{ l, r }`, zero for a leg in line with the trunk. */
export function hipBends(skeleton) {
  const joint = name => skeleton.bones.findIndex(bone => bone.name === name), pelvis = joint('pelvis'), legs = ['l', 'r'].map(side => [side, joint('thigh_' + side), joint('calf_' + side)]);
  const own = new Matrix4(), turn = new Matrix4(), hip = new Vector3(), knee = new Vector3();
  const lie = side => {
    const [, a, b] = legs[side];
    hip.setFromMatrixPosition(own.copy(skeleton.boneInverses[a]).invert());
    knee.setFromMatrixPosition(own.copy(skeleton.boneInverses[b]).invert()).sub(hip).normalize();
    // Where the pelvis would see the same leg now.
    own.multiplyMatrices(skeleton.bones[a].matrixWorld, skeleton.boneInverses[a]);
    turn.multiplyMatrices(skeleton.bones[pelvis].matrixWorld, skeleton.boneInverses[pelvis]).invert().multiply(own);
    knee.transformDirection(turn);
    return Math.atan2(knee.z, -knee.y);
  };
  const degrees = angle => angle * 180 / Math.PI, rest = legs.map(([, a, b]) => {
    hip.setFromMatrixPosition(own.copy(skeleton.boneInverses[a]).invert());
    knee.setFromMatrixPosition(own.copy(skeleton.boneInverses[b]).invert()).sub(hip);
    return Math.atan2(knee.z, -knee.y);
  });
  return () => {
    for (const [, a] of legs) skeleton.bones[a].updateWorldMatrix(true, false);
    return Object.fromEntries(legs.map(([side], k) => [side, degrees(lie(k) - rest[k])]));
  };
}
