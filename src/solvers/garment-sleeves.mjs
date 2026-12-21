import { MathUtils, Vector3 } from 'three';

const { smoothstep } = MathUtils;

// Measure along the cutting line, including vertices added when sewing
// colour panels. The lower arm's weight gives the turn of each section.
function elbowShape(mesh, { side, sign, elbow, frame, relief, cut }, moving) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const lower = mesh.skeleton.bones.findIndex(b => b.name === 'lowerarm_' + side);
  const across = new Vector3();
  const along = new Vector3(), radial = new Vector3(), front = new Vector3();
  const offsets = [], shifts = [];
  for (let i = 0; i < position.count; i++) {
    radial.fromArray(cut, 3 * i).sub(elbow);
    if (radial.lengthSq() > .17 ** 2) continue;
    let turn = 0;
    for (let j = 0; j < 4; j++) if (skinIndex.getComponent(i, j) === lower) turn += skinWeight.getComponent(i, j);
    frame(turn, along, across, front);
    const t = radial.dot(along);
    radial.addScaledVector(along, -t);
    const radius = radial.length();
    if (radius < .015 || radius > .094) continue;
    radial.normalize();
    const shift = relief(t, -sign * radial.dot(across), radial.dot(front), radius);
    if (!shift) continue;
    moving[i] = 1;
    offsets.push(3 * i);
    radial.multiplyScalar(shift).toArray(shifts, shifts.length);
  }
  return { offsets: Uint32Array.from(offsets), shifts: Float32Array.from(shifts) };
}

// Draw the cuff towards the elbow as the outside seam comes under
// tension. A sewn cuff travels as one piece. Spread the shortening
// through the free cloth between its top seam and the elbow.
export function sleeveMotion({ bones }, mesh, data, moving) {
  const { position } = mesh.geometry.attributes;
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
    for (const i of contact) moving[i] = 1;
    const shape = elbowShape(mesh, arm, moving);
    if (offsets.length || shape.offsets.length || contact.length) sleeves.push({
      shape, arm,
      shoulder: bones['upperarm_' + side], elbow: bones['lowerarm_' + side], hand: bones['hand_' + side],
      axis, share: cuff / length, offsets: Uint32Array.from(offsets), weights: Float32Array.from(weights),
    });
  }
  const at = (out, bone) => out.setFromMatrixPosition(bone.matrixWorld);
  function apply(frame) {
    if (frame.hidden || !sleeves.length) return;
    at(up, bones.neck_01).sub(at(p, bones.spine_01)).normalize();
    for (const { shoulder, elbow, hand, axis, share, offsets, weights, shape, arm } of sleeves) {
      at(upper, elbow).sub(at(p, shoulder)).normalize();
      at(lower, hand).sub(at(p, elbow)).normalize();
      const reach = smoothstep(up.dot(upper), -.87, .92);
      const angle = -upper.dot(lower);
      arm.release();
      // The cut allows for the slight bend of a hanging arm.
      const bend = smoothstep(angle, -.90, .55);
      const pull = share * (.008 * reach + .009 * bend);

      const a = position.array;
      const flex = smoothstep(angle, -.60, .46);
      if (flex) for (let j = 0; j < shape.offsets.length; j++) {
        const k = shape.offsets[j];
        a[k] += flex * shape.shifts[3 * j];
        a[k + 1] += flex * shape.shifts[3 * j + 1];
        a[k + 2] += flex * shape.shifts[3 * j + 2];
      }
      if (pull) for (let j = 0; j < offsets.length; j++) {
        const k = offsets[j], d = pull * weights[j];
        a[k] -= d * axis.x;
        a[k + 1] -= d * axis.y;
        a[k + 2] -= d * axis.z;
      }
      arm.press();
    }
  }
  apply.shade = () => { for (const { arm } of sleeves) arm.shade(); };
  return apply;
}
