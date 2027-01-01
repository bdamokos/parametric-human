// The cloth round the top of a thigh is held by the waistband and by the other leg. When the
// thigh turns outwards or inwards, the cloth goes along further down only. Carried all the way
// round at the top, the wide cut of a leg would stick out in front of the hip and at its side,
// and come up over the waistband of somebody who sits cross-legged.
import { MathUtils, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';

const { lerp, smoothstep } = MathUtils;

/** Takes the turn of the thighs out of the cloth above, with its shading. `poser` skins the listed stitches. */
export function turnedLegs({ skeleton: { bones, boneInverses }, geometry }, { legs, fork, cap }, stitches, poser) {
  const { position, normal, skinIndex, skinWeight } = geometry.attributes;
  const own = legs.map(({ side, hip, upper }) => ({ bone: bones.findIndex(({ name }) => name === 'thigh_' + side), hip, axis: new Vector3(0, 1, 0).applyQuaternion(upper), way: new Matrix3(), turn: 0 }));
  const low = lerp(fork, cap, .9), held = [];
  for (const { id, d } of stitches) {
    const share = 1 - smoothstep(d, fork, low), parts = own.map(({ bone }) => [0, 1, 2, 3].reduce((sum, k) => sum + (skinIndex.getComponent(id, k) === bone && skinWeight.getComponent(id, k)), 0));
    if (share * (parts[0] + parts[1]) > .01) held.push({ id, share, parts });
  }
  const skin = poser(held.map(({ id }) => id)), m = new Matrix4(), q = new Quaternion(), p = new Vector3(), was = new Vector3(), by = new Vector3();
  // Tells whether anything moved. Up to 15 degrees, as in everyday stances and a walk, nothing shows and nothing is worked out.
  return toPelvis => {
    for (const leg of own) {
      q.setFromRotationMatrix(m.multiplyMatrices(bones[leg.bone].matrixWorld, boneInverses[leg.bone]).premultiply(toPelvis));
      leg.way.setFromMatrix4(m);
      const angle = 2 * Math.atan2(leg.axis.dot(q), q.w), turn = angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
      leg.turn = turn * smoothstep(Math.abs(turn), .26, .55);
    }
    if (!own.some(({ turn }) => turn)) return false;
    skin.pose(toPelvis);
    for (let i = 0; i < held.length; i++) {
      const { id, share, parts } = held[i];
      if (!(parts[0] && own[0].turn) && !(parts[1] && own[1].turn)) continue;
      skin.read(i, was);
      by.set(0, 0, 0);
      let round = 0;
      for (let k = 0; k < 2; k++) {
        const { hip, axis, way, turn } = own[k], back = -share * turn;
        if (!back || !parts[k]) continue;
        was.fromBufferAttribute(position, id).sub(hip);
        p.copy(was).applyAxisAngle(axis, back).sub(was);
        by.addScaledVector(p.applyMatrix3(way), parts[k]);
        round += parts[k] * back;
      }
      skin.write(i, by.x, by.y, by.z, .26);
      // The cloth goes round nearly in its own plane, so its shading turns with it.
      p.fromBufferAttribute(normal, id).applyAxisAngle(own[parts[0] > parts[1] ? 0 : 1].axis, round);
      normal.setXYZ(id, p.x, p.y, p.z);
    }
    return true;
  };
}
