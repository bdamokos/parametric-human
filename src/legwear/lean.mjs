import { Matrix3, Matrix4, MathUtils, Vector3 } from 'three';

// How much of its stand off the skin the knit keeps in a bent hip, and how much more it gets for that at most.
const HIP = [.8, 1];
// The same at the root of the toes, where skin folds sharply, metres around their joint and how far they bend back.
const TOES = [1.5, 1.2], ROOT = .05, BEND = 50 * MathUtils.DEG2RAD;

const move = ({ x, y, z }, by) => new Matrix4().makeTranslation(by * x, by * y, by * z);

/** The turns of all bones in `bent`, in the layout of a posed palette, with the toes bent back about their joints `balls`. */
export function onToes(bones, bent, balls) {
  const at = [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14], m = new Matrix4();
  for (const { bone, joint } of balls) {
    const own = bent.subarray(12 * bones.indexOf(bone)).subarray(0, 12), { elements } = m.identity();
    at.forEach((e, k) => { elements[e] = own[k]; });
    m.multiply(move(joint, 1)).multiply(new Matrix4().makeRotationX(-BEND)).multiply(move(joint, -1));
    at.forEach((e, k) => { own[k] = elements[e]; });
  }
  return bent;
}

/** Which way the knit stands off each point of the skin. Straight up from the skin of a standing figure, a stitch in
 * the fold of the hip comes to lie flat on its neighbours once the thigh is raised, and one at the root of a toe once
 * the heel is. It leans so that it is clear of them in both. `bent` turns every bone as somebody sits on their toes, in
 * the layout of a posed palette, and `balls` are the joints of the toes. */
export function leanInFold(points, normals, triangles, { skinIndex, skinWeight }, { bent, hip, reach, balls = [] }) {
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
  const near = i => {
    const [x, y, z] = points.subarray(3 * i, 3 * i + 3);
    return Math.abs(y - hip) < reach ? HIP : balls.some(({ joint: ball }) => x * ball.x > 0 && y < ball.y + ROOT && Math.abs(z - ball.z) < ROOT) ? TOES : null;
  };
  for (let k = 0; k < triangles.length; k += 3) {
    const face = [triangles[k], triangles[k + 1], triangles[k + 2]];
    if (!face.some(near)) continue;
    const [a, b, c] = face.map(place);
    n.subVectors(b.at, a.at).cross(d.subVectors(c.at, a.at));
    for (const corner of [a, b, c]) corner.up.add(n);
  }
  for (const [i, { by, up }] of placed) {
    const fold = near(i);
    if (!fold) continue;
    const [kept, most] = fold;
    n.fromArray(normals, 3 * i);
    up.normalize();
    // Of one length off the skin, so much is left in the bend.
    const left = d.copy(n).applyMatrix3(m.fromArray(by)).dot(up), lacking = kept - left;
    if (lacking <= 0 || left > .95 || Math.abs(m.determinant()) < .05) continue;
    d.copy(up).applyMatrix3(m.invert()).multiplyScalar(lacking).clampLength(0, most).add(n);
    d.addScaledVector(n, MathUtils.clamp(HIP[0] - d.dot(n), 0, 1)).toArray(out, 3 * i);
  }
  return out;
}
