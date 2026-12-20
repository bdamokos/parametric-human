import { MathUtils, Vector3 } from 'three';

// Draw the cuff towards the elbow as the outside seam comes under
// tension. A sewn cuff travels as one piece. Spread the shortening
// through the free cloth between its top seam and the elbow.
export function sleeveMotion({ bones }, mesh, data, moving) {
  const { position } = mesh.geometry.attributes;
  const p = new Vector3(), upper = new Vector3(), lower = new Vector3(), up = new Vector3();
  const sleeves = [];
  for (const { side, elbow, axis, cuff, length } of data) {
    const offsets = [], weights = [];
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).sub(elbow);
      const d = p.dot(axis);
      if (d <= .045 || d > cuff + .015 || p.addScaledVector(axis, -d).lengthSq() > .11 ** 2) continue;
      offsets.push(3 * i);
      moving[i] = 1;
      weights.push(MathUtils.smoothstep(d, .045, cuff - .035));
    }
    if (offsets.length) sleeves.push({
      shoulder: bones['upperarm_' + side], elbow: bones['lowerarm_' + side], hand: bones['hand_' + side],
      axis, share: cuff / length, offsets: Uint32Array.from(offsets), weights: Float32Array.from(weights),
    });
  }
  const at = (out, bone) => out.setFromMatrixPosition(bone.matrixWorld);
  return frame => {
    if (frame.hidden || !sleeves.length) return;
    at(up, bones.neck_01).sub(at(p, bones.spine_01)).normalize();
    for (const { shoulder, elbow, hand, axis, share, offsets, weights } of sleeves) {
      at(upper, elbow).sub(at(p, shoulder)).normalize();
      at(lower, hand).sub(at(p, elbow)).normalize();
      const reach = MathUtils.smoothstep(up.dot(upper), -.87, .92);
      const bend = MathUtils.smoothstep(-upper.dot(lower), -.98, .55);
      const pull = share * (.008 * reach + .009 * bend);
      if (!pull) continue;
      const a = position.array;
      for (let j = 0; j < offsets.length; j++) {
        const k = offsets[j], d = pull * weights[j];
        a[k] -= d * axis.x;
        a[k + 1] -= d * axis.y;
        a[k + 2] -= d * axis.z;
      }
    }
  };
}
