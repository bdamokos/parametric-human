import { Matrix3, MathUtils, Vector3 } from 'three';

// How much of its stand off the skin the knit keeps in a bent hip.
const KEPT = .8;

/** Which way the knit stands off each point of the skin. Straight up from the skin of a standing figure, a stitch in
 * the fold of the hip comes to lie flat on its neighbours once the thigh is raised. It leans so that it is clear of
 * them in both. `bent` turns every bone as somebody sits, in the layout of a posed palette. */
export function leanInFold(points, normals, triangles, { skinIndex, skinWeight }, { bent, hip, reach }) {
  const out = Float32Array.from(normals), placed = new Map(), n = new Vector3(), d = new Vector3(), m = new Matrix3();
  const place = i => {
    if (placed.has(i)) return placed.get(i);
    const x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2], by = new Float64Array(12);
    for (let k = 0; k < 4; k++) {
      const share = skinWeight.getComponent(i, k), o = 12 * skinIndex.getComponent(i, k);
      if (share) for (let c = 0; c < 12; c++) by[c] += share * bent[o + c];
    }
    const at = { by, up: new Vector3(), at: new Vector3(...[0, 1, 2].map(r => by[r] * x + by[r + 3] * y + by[r + 6] * z + by[r + 9])) };
    placed.set(i, at);
    return at;
  };
  const near = i => Math.abs(points[3 * i + 1] - hip) < reach;
  for (let k = 0; k < triangles.length; k += 3) {
    const face = [triangles[k], triangles[k + 1], triangles[k + 2]];
    if (!face.some(near)) continue;
    const [a, b, c] = face.map(place);
    n.subVectors(b.at, a.at).cross(d.subVectors(c.at, a.at));
    for (const corner of [a, b, c]) corner.up.add(n);
  }
  for (const [i, { by, up }] of placed) if (near(i)) {
    n.fromArray(normals, 3 * i);
    up.normalize();
    // Of one length off the skin, so much is left in the bend.
    const lacking = KEPT - d.copy(n).applyMatrix3(m.fromArray(by)).dot(up);
    if (lacking <= 0 || Math.abs(m.determinant()) < .05) continue;
    d.copy(up).applyMatrix3(m.invert()).multiplyScalar(lacking).clampLength(0, 1).add(n);
    d.addScaledVector(n, MathUtils.clamp(KEPT - d.dot(n), 0, 1)).toArray(out, 3 * i);
  }
  return out;
}
