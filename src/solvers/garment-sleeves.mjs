import { MathUtils, Vector3 } from 'three';

const { smoothstep } = MathUtils;

// Where the skeleton has moved since the last pose, lay the armhole for it
// before anything else moves, and give the posed cloth back afterwards.
function armhole({ geometry: { attributes: { position, normal } } }, { refit }) {
  let kept;
  return {
    fit: () => refit(() => {
      kept ??= [position, normal].map(({ array }) => new Float32Array(array.length));
      kept[0].set(position.array);
      kept[1].set(normal.array);
    }),
    restore() {
      position.array.set(kept[0]);
      normal.array.set(kept[1]);
      position.needsUpdate = normal.needsUpdate = true;
    },
  };
}

// A short sleeve has nothing else to move.
export const armholeMotion = (figure, mesh, data) => Object.assign(() => {}, armhole(mesh, data));

// Draw the cuff towards the elbow as the outside seam comes under
// tension. A sewn cuff travels as one piece. Spread the shortening
// through the free cloth between its top seam and the elbow. The folds at
// the elbow belong to the pose. Bring them up to date with the skeleton.
export function sleeveMotion({ bones }, mesh, data, moving) {
  const { position, normal } = mesh.geometry.attributes;
  const index = mesh.geometry.index.array;
  const p = new Vector3(), upper = new Vector3(), lower = new Vector3(), up = new Vector3();
  const sleeves = [];
  for (const arm of data) {
    const { side, elbow, axis, cuff, length, cut, contact } = arm;
    const offsets = [], weights = [];
    for (let i = 0; i < position.count; i++) {
      p.fromArray(cut, 3 * i).sub(elbow);
      const d = p.dot(axis);
      if (d <= .045 || d > cuff + .015 || p.addScaledVector(axis, -d).lengthSq() > .11 ** 2) continue;
      offsets.push(3 * i);
      moving[i] = 1;
      weights.push(smoothstep(d, .045, cuff - .035));
    }
    const near = new Set([...contact, ...offsets.map(k => k / 3)]), shaded = new Set(near);
    for (const i of contact) moving[i] = 1;
    // Moving cloth is lit afresh together with the faces round it.
    for (let k = 0; k < index.length; k += 3) {
      const ring = [index[k], index[k + 1], index[k + 2]];
      if (ring.some(i => near.has(i))) for (const i of ring) shaded.add(i);
    }
    if (offsets.length || contact.length) sleeves.push({
      arm, shoulder: bones['upperarm_' + side], elbow: bones['lowerarm_' + side], hand: bones['hand_' + side],
      axis, share: cuff / length, offsets: Uint32Array.from(offsets), weights: Float32Array.from(weights),
      shading: Uint32Array.from(shaded, i => 3 * i),
    });
  }
  for (const sleeve of sleeves) sleeve.light = new Float32Array(3 * sleeve.shading.length);
  const at = (out, bone) => out.setFromMatrixPosition(bone.matrixWorld);
  function apply(frame) {
    if (frame.hidden || !sleeves.length) return;
    at(up, bones.neck_01).sub(at(p, bones.spine_01)).normalize();
    for (const { arm, shoulder, elbow, hand, axis, share, offsets, weights, shading, light } of sleeves) {
      at(upper, elbow).sub(at(p, shoulder)).normalize();
      at(lower, hand).sub(at(p, elbow)).normalize();
      const reach = smoothstep(up.dot(upper), -.87, .92);
      // The cut allows for the slight bend of a hanging arm.
      const pull = share * (.008 * reach + .009 * smoothstep(-upper.dot(lower), -.90, .55));
      arm.press();
      const a = position.array, n = normal.array;
      if (pull) for (let j = 0; j < offsets.length; j++) {
        const k = offsets[j], d = pull * weights[j];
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
  Object.assign(apply, armhole(mesh, data));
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
