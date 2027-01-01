// The cloth round the top of a thigh is held by the waistband and by the other leg. When the
// thigh turns outwards or inwards, the cloth goes along further down only. Carried all the way
// round at the top, the wide cut of a leg would stick out in front of the hip and at its side,
// and come up over the waistband of somebody who sits cross-legged.
import { MathUtils, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { shader } from '../shared/shade-again.mjs';

const { lerp, smoothstep } = MathUtils;

/** Takes the turn of the thighs out of the cloth above. `poser` skins the listed stitches, `shade` lights them as they lie. */
export function turnedLegs({ skeleton: { bones, boneInverses }, geometry }, { legs, fork, cap }, stitches, poser) {
  const { position, normal, skinIndex, skinWeight } = geometry.attributes;
  const own = legs.map(({ side, hip, upper }) => ({ bone: bones.findIndex(({ name }) => name === 'thigh_' + side), hip, axis: new Vector3(0, 1, 0).applyQuaternion(upper), way: new Matrix3(), turn: 0, raised: 0, flat: 0, far: 0 }));
  const low = lerp(fork, cap, .9), held = [];
  for (const { id, d, ridge } of stitches) {
    const parts = own.map(({ bone }) => [0, 1, 2, 3].reduce((sum, k) => sum + (skinIndex.getComponent(id, k) === bone && skinWeight.getComponent(id, k)), 0));
    const share = 1 - smoothstep(d, fork, low);
    if (share * (parts[0] + parts[1]) > .01) held.push({ id, share, parts, ridge });
  }
  const skin = poser(held.map(({ id }) => id)), m = new Matrix4(), q = new Quaternion(), p = new Vector3(), was = new Vector3(), by = new Vector3();
  // In the cut, cloth that has been turned back lies crumpled where both the pelvis and a thigh hold it,
  // and light on that is wrong. So it is taken from the cloth as it is drawn.
  function lamp() {
    const drawn = new Float32Array(position.array.length), light = shader(geometry, held.map(({ id }) => id), drawn, drawn.slice()), near = [...light.corners], at = new Map(near.map((id, i) => [id, i])), skin = poser(near);
    const lit = held.map(({ id, share, parts }) => ({ i: at.get(id), id, side: parts[0] > parts[1] ? 0 : 1, share: smoothstep(share * (parts[0] + parts[1]), .01, .2) }));
    return toPelvis => {
      skin.pose(toPelvis);
      near.forEach((id, i) => skin.read(i, p).toArray(drawn, 3 * id));
      const lights = light();
      for (const { i, id, side, share } of lit) {
        const much = share * own[side].far;
        if (!much) continue;
        skin.read(i, was);
        skin.back(p.fromArray(lights, 3 * id));
        p.lerpVectors(was.fromBufferAttribute(normal, id), p, much).normalize();
        normal.setXYZ(id, p.x, p.y, p.z);
      }
      normal.needsUpdate = true;
    };
  }
  let light;
  // Tells whether anything moved. Up to 10 degrees, as in everyday stances and a walk, nothing shows and nothing is worked out.
  const turnBack = toPelvis => {
    for (const leg of own) {
      q.setFromRotationMatrix(m.multiplyMatrices(bones[leg.bone].matrixWorld, boneInverses[leg.bone]).premultiply(toPelvis));
      leg.way.setFromMatrix4(m);
      const angle = 2 * Math.atan2(leg.axis.dot(q), q.w), turn = angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
      leg.turn = turn;
      leg.far = smoothstep(Math.abs(turn), .17, .35);
      leg.raised = 1 - smoothstep(p.copy(leg.axis).applyMatrix3(leg.way).dot(leg.axis), .3, .8);
      // A pressed crease would stand on the raised thigh of somebody who sits cross-legged like a fin.
      leg.flat = smoothstep(Math.abs(turn), .35, .7) * leg.raised;
    }
    if (!own.some(({ far }) => far)) return false;
    // A single leg that is laid over the other one takes more of its cloth along.
    const turns = own.map(({ turn }) => Math.abs(turn)), even = Math.min(...turns);
    own.forEach((leg, k) => { leg.turn *= leg.far * (turns[k] && 1 - .6 * leg.raised * (1 - even / turns[k])); });
    skin.pose(toPelvis);
    for (let i = 0; i < held.length; i++) {
      const { id, share, parts, ridge: [x, z] } = held[i];
      if (!(parts[0] && own[0].turn) && !(parts[1] && own[1].turn)) continue;
      skin.read(i, was);
      by.set(0, 0, 0);
      for (let k = 0; k < 2; k++) {
        const { hip, axis, way, turn, flat } = own[k], back = -share * turn, less = flat * smoothstep(share, 0, .5);
        if (!back || !parts[k]) continue;
        was.fromBufferAttribute(position, id).sub(hip);
        p.copy(was);
        p.x -= less * x; p.z -= less * z;
        p.applyAxisAngle(axis, back).sub(was);
        by.addScaledVector(p.applyMatrix3(way), parts[k]);
      }
      skin.write(i, by.x, by.y, by.z, .26);
    }
    return true;
  };
  return Object.assign(turnBack, { shade: toPelvis => (light ??= lamp())(toPelvis) });
}
