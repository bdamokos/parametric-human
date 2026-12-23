// How deep the digits of one hand run into each other, in metres, without an
// upper limit. Every vertex of one digit is measured against the nearest skin
// of the others. Skin a short way apart over the surface, or on one triangle
// with the other digit, is the web between them, which folds together.
import { Vector3 } from 'three';
import { DIGITS } from '../../src/shared/hand-model.mjs';
import { handSkin, poseSkin } from '../../src/shared/hand-contact.mjs';

const a = new Vector3(), b = new Vector3(), c = new Vector3(), ab = new Vector3(), ac = new Vector3(), ap = new Vector3(), q = new Vector3();

// Nearest point of a triangle. Christer Ericson, Real-Time Collision Detection, 5.1.5.
function nearest(p) {
  ab.subVectors(b, a);
  ac.subVectors(c, a);
  ap.subVectors(p, a);
  const d1 = ab.dot(ap), d2 = ac.dot(ap);
  if (d1 <= 0 && d2 <= 0) return q.copy(a);
  ap.subVectors(p, b);
  const d3 = ab.dot(ap), d4 = ac.dot(ap);
  if (d3 >= 0 && d4 <= d3) return q.copy(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return q.copy(a).addScaledVector(ab, d1 / (d1 - d3));
  ap.subVectors(p, c);
  const d5 = ab.dot(ap), d6 = ac.dot(ap);
  if (d6 >= 0 && d5 <= d6) return q.copy(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return q.copy(a).addScaledVector(ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 >= d3 && d5 >= d6) return q.copy(b).addScaledVector(c.clone().sub(b), (d4 - d3) / (d4 - d3 + d5 - d6));
  const w = 1 / (va + vb + vc);
  return q.copy(a).addScaledVector(ab, vb * w).addScaledVector(ac, vc * w);
}

// The deepest of `points(d)` in the skin of each digit d.
function deepest(skeleton, side, points) {
  const skin = handSkin(skeleton, side), { faces, region, posed, members } = skin, worst = { depth: 0, pair: null };
  poseSkin(skin, skin.model.measure());
  const normals = Array.from({ length: skin.count }, () => new Vector3()), centre = new Vector3();
  const load = f => [a, b, c].forEach((v, k) => v.fromArray(posed, 3 * f[k]));
  for (const f of faces) {
    load(f);
    ab.subVectors(b, a).cross(ac.subVectors(c, a));
    for (const i of f) normals[i].add(ab);
  }
  for (const n of normals) n.normalize();
  for (let d = 0; d < 5; d++) {
    const own = faces.filter(f => f.every(i => region[i] === d));
    // Where the digit joins the palm its skin is open, and inside means nothing.
    const rim = new Set(members[d].filter(i => skin.fans[i].some(f => faces[f].some(j => region[j] !== d))));
    for (const [name, p, id] of points(d, skin)) {
      let best = Infinity, depth = 0;
      for (const f of own) {
        load(f);
        if (centre.copy(a).distanceTo(p) > best + .02) continue;
        const distance = nearest(p).distanceTo(p);
        if (distance >= best) continue;
        best = distance;
        const inside = f.some(j => rim.has(j) || id !== undefined && skin.kin[id * skin.count + j]) ? 0 : Math.max(...f.map(j => ap.subVectors(q, p).dot(normals[j])));
        depth = inside > 0 && f.every(j => ap.subVectors(q, p).dot(normals[j]) > 0) ? distance : 0;
      }
      if (depth > worst.depth) Object.assign(worst, { depth, pair: name + ' in ' + DIGITS[d] });
    }
  }
  return worst;
}

export const digitDepth = (skeleton, side) => deepest(skeleton, side, (d, { members, posed, fans, faces, region }) =>
  members.slice(0, 5).flatMap((ids, e) => (e === d ? [] : ids.filter(i => !fans[i].some(f => faces[f].some(j => region[j] === d))).map(i => [DIGITS[e], new Vector3().fromArray(posed, 3 * i), i]))));

// How deep a ring runs into the fingers beside the one that wears it.
export function ringDepth(skeleton, side, digit, meshes) {
  const inHand = skeleton.getBoneByName('hand_' + side[0]).matrixWorld.clone().invert(), points = [];
  for (const mesh of meshes) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    points.push(['ring', mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).applyMatrix4(inHand)]);
  }
  // Only points beside a finger can lie in it.
  const close = (p, ids, posed) => ids.some(i => Math.hypot(p.x - posed[3 * i], p.y - posed[3 * i + 1], p.z - posed[3 * i + 2]) < .006);
  return deepest(skeleton, side, (d, { members, posed }) => (DIGITS[d] === digit ? [] : points.filter(([, p]) => close(p, members[d], posed))));
}
