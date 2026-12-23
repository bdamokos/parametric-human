// Which parts of the skin are drawn finer, for the surface and for the solvers
// that measure contact on the fingertips.
import { Vector3 } from 'three';

// Divide a triangle at the midpoints of its edges, or -1 where an edge stays
// whole. Two chosen corners split the one edge between them.
export function split(a, b, c, midpoint) {
  const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
  if (ab >= 0 && bc >= 0 && ca >= 0) return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]];
  if (ab >= 0) return [[a, ab, c], [ab, b, c]];
  if (bc >= 0) return [[b, bc, a], [bc, c, a]];
  if (ca >= 0) return [[c, ca, b], [ca, a, b]];
  return [[a, b, c]];
}

// Whether a vertex belongs to the last link of a digit, where the outline of a
// round fingertip needs more points than the rest of the body.
export function onFingertip(mesh) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, tips = new Set();
  mesh.skeleton.bones.forEach((bone, i) => {
    if (/^(thumb|index|middle|ring|pinky)_03_/.test(bone.name)) tips.add(i);
  });
  return i => {
    let share = 0;
    for (let k = 0; k < 4; k++) if (tips.has(skinIndex.getComponent(i, k))) share += skinWeight.getComponent(i, k);
    return share > .4;
  };
}

// Whether a vertex belongs to the hand or its wrist. The surface is drawn finer
// there, so that knuckles and joints stay round as they bend.
export function onHand(mesh) {
  const { attributes: { position, skinIndex, skinWeight }, userData: { fullPosition = position } } = mesh.geometry, { bones, boneInverses } = mesh.skeleton, own = new Set();
  bones.forEach((bone, i) => {
    if (/^(hand|thumb|index|middle|ring|pinky)_/.test(bone.name)) own.add(i);
  });
  const wrists = ['l', 'r'].map(s => {
    const [hand, knuckle] = ['hand_', 'middle_01_'].map(name => boneInverses[bones.findIndex(b => b.name === name + s)]);
    const at = new Vector3().setFromMatrixPosition(hand.clone().invert());
    return { at, reach: .75 * at.distanceTo(new Vector3().setFromMatrixPosition(knuckle.clone().invert())) };
  }), p = new Vector3();
  return i => {
    let share = 0;
    for (let k = 0; k < 4; k++) if (own.has(skinIndex.getComponent(i, k))) share += skinWeight.getComponent(i, k);
    if (share > .04) return true;
    p.fromBufferAttribute(fullPosition, i);
    return wrists.some(({ at, reach }) => p.distanceTo(at) < reach);
  };
}
