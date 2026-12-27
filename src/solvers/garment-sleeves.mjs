import { MathUtils, Vector3 } from 'three';

const { smoothstep } = MathUtils;

// Draw the cuff towards the elbow as the outside seam comes under
// tension. A sewn cuff travels as one piece. Spread the shortening
// through the free cloth between its top seam and the elbow. The folds at
// the elbow belong to the pose. Bring them up to date with the skeleton.
export function sleeveMotion({ bones }, mesh, data, moving) {
  const { position, normal } = mesh.geometry.attributes;
  const index = (mesh.geometry.userData.sewnIndex ?? mesh.geometry.index).array;
  const p = new Vector3(), upper = new Vector3(), lower = new Vector3(), up = new Vector3();
  const sleeves = [];
  for (const arm of data) {
    const { side, elbow, axis, cuff, length, cut, contact } = arm;
    const offsets = [], weights = [], deepWeights = [];
    for (let i = 0; i < position.count; i++) {
      p.fromArray(cut, 3 * i).sub(elbow);
      const d = p.dot(axis);
      if (d <= .045 || d > cuff + .015 || p.addScaledVector(axis, -d).lengthSq() > .11 ** 2) continue;
      offsets.push(3 * i);
      moving[i] = 1;
      weights.push(smoothstep(d, .045, cuff - .035));
      // Let the pressed crook keep the length it has under compression.
      // The motion of the cuff tapers out before it reaches those folds.
      deepWeights.push(smoothstep(d, Math.min(.09, .53 * cuff), cuff - .035));
    }
    // Moving cloth is lit afresh together with the faces round it.
    const near = new Uint8Array(position.count), shaded = new Uint8Array(position.count), shading = [];
    for (const i of contact) near[i] = moving[i] = 1;
    for (const k of offsets) near[k / 3] = 1;
    for (let k = 0; k < index.length; k += 3) {
      const a = index[k], b = index[k + 1], c = index[k + 2];
      if (near[a] || near[b] || near[c]) shaded[a] = shaded[b] = shaded[c] = 1;
    }
    for (let i = 0; i < position.count; i++) if (shaded[i] || near[i]) shading.push(3 * i);
    if (offsets.length || contact.length) sleeves.push({
      arm, shoulder: bones['upperarm_' + side], elbow: bones['lowerarm_' + side], hand: bones['hand_' + side],
      axis, share: cuff / length, offsets: Uint32Array.from(offsets), weights: Float32Array.from(weights), deepWeights: Float32Array.from(deepWeights),
      shading: Uint32Array.from(shading),
    });
  }
  for (const sleeve of sleeves) sleeve.light = new Float32Array(3 * sleeve.shading.length);
  const at = (out, bone) => out.setFromMatrixPosition(bone.matrixWorld);
  function apply(frame) {
    if (frame.hidden || !sleeves.length) return;
    at(up, bones.neck_01).sub(at(p, bones.spine_01)).normalize();
    for (const { arm, shoulder, elbow, hand, axis, share, offsets, weights, deepWeights, shading, light } of sleeves) {
      at(upper, elbow).sub(at(p, shoulder)).normalize();
      at(lower, hand).sub(at(p, elbow)).normalize();
      const reach = up.dot(upper), flex = -upper.dot(lower), bend = smoothstep(flex, -.90, .55);
      const deep = smoothstep(flex, -.12, .50);
      // The cut allows for the slight bend of a hanging arm.
      // On an arm held up the sleeve slides down towards the shoulder, unless a
      // bent elbow holds it.
      const pull = share * (.008 * smoothstep(reach, -.87, .92) + arm.climb * smoothstep(reach, -.05, .85) * (1 - bend) + .009 * bend);
      arm.press();
      const a = position.array, n = normal.array;
      if (pull) for (let j = 0; j < offsets.length; j++) {
        const k = offsets[j], d = pull * MathUtils.lerp(weights[j], deepWeights[j], deep);
        a[k] -= d * axis.x;
        a[k + 1] -= d * axis.y;
        a[k + 2] -= d * axis.z;
      }
      // Sliding along the arm does not turn the cloth.
      for (let j = 0, e = 0; j < shading.length; j++, e += 3) {
        const k = shading[j];
        light[e] = n[k]; light[e + 1] = n[k + 1]; light[e + 2] = n[k + 2];
      }
    }
  }
  apply.shade = () => {
    const n = normal.array;
    for (const { shading, light } of sleeves) for (let j = 0, e = 0; j < shading.length; j++, e += 3) {
      const k = shading[j];
      n[k] = light[e]; n[k + 1] = light[e + 1]; n[k + 2] = light[e + 2];
    }
    normal.needsUpdate = true;
  };
  return apply;
}
