// The cloth round the top of a thigh is held by the waistband and by the other leg. When the
// thigh turns outwards or inwards, the cloth goes along further down only. Carried all the way
// round at the top, the wide cut of a leg would stick out in front of the hip and at its side,
// and come up over the waistband of somebody who sits cross-legged.
import { MathUtils, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';

const { lerp, smoothstep } = MathUtils;

/** Takes the turn of the thighs out of the cloth above, as the pelvis sees them. `poser` skins the listed stitches. */
export function turnedLegs({ skeleton: { bones, boneInverses }, geometry }, { legs, fork, cap }, stitches, poser) {
  const { position, skinIndex, skinWeight } = geometry.attributes;
  const own = legs.map(({ side, hip, upper }) => ({ bone: bones.findIndex(({ name }) => name === 'thigh_' + side), hip, axis: new Vector3(0, 1, 0).applyQuaternion(upper), way: new Matrix3(), turn: 0 }));
  const low = lerp(fork, cap, .9), held = [];
  for (const { id, d } of stitches) {
    const share = 1 - smoothstep(d, fork, low), parts = own.map(({ bone }) => [0, 1, 2, 3].reduce((sum, k) => sum + (skinIndex.getComponent(id, k) === bone && skinWeight.getComponent(id, k)), 0));
    if (share * (parts[0] + parts[1]) > .01) held.push({ id, share, parts });
  }
  const ids = held.map(({ id }) => id), skin = poser(ids), m = new Matrix4(), q = new Quaternion(), p = new Vector3(), was = new Vector3(), by = new Vector3();
  // Tells whether anything moved. A few degrees, as in any stance or walk, stay as they are.
  const apply = toPelvis => {
    for (const leg of own) {
      q.setFromRotationMatrix(m.multiplyMatrices(bones[leg.bone].matrixWorld, boneInverses[leg.bone]).premultiply(toPelvis));
      leg.way.setFromMatrix4(m);
      const angle = 2 * Math.atan2(leg.axis.dot(q), q.w), turn = angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
      leg.turn = turn * smoothstep(Math.abs(turn), .12, .45);
    }
    if (!own.some(({ turn }) => turn)) return false;
    skin.pose(toPelvis);
    held.forEach(({ id, share, parts }, i) => {
      skin.read(i, was);
      by.set(0, 0, 0);
      own.forEach(({ hip, axis, way, turn }, leg) => {
        if (!turn || !parts[leg]) return;
        was.fromBufferAttribute(position, id).sub(hip);
        p.copy(was).applyAxisAngle(axis, -share * turn).sub(was);
        by.addScaledVector(p.applyMatrix3(way), parts[leg]);
      });
      skin.write(i, by.x, by.y, by.z, .26);
    });
    return true;
  };
  return { ids, apply };
}
