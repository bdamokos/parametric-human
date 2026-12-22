// Which part of the skin is drawn finer at the fingertips, for the surface and
// for the solvers that measure contact on it.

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
