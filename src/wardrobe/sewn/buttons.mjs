// The buttons of a sewn shirt. The joints and the lap stretch and gather the cloth, and
// would do the same to what is sewn on it. A button turns and moves with the cloth
// around it as a whole, and keeps its shape.
import { Vector3 } from 'three';

// How far around the middle of a button the cloth has a say, and how far a fold beneath
// may push it out, in metres.
const around = .013, most = .003;

export function rigidButtons({ mesh, rest, restNormal, cloth, parts, index }, bones, blended, shift) {
  const { skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes, v = new Vector3(), at = i => new Vector3().fromArray(rest, 3 * i);
  const part = parts.find(({ name }) => name === 'button');
  if (!part) return () => {};
  // The stitches of one button follow each other, and the next one begins elsewhere.
  const ids = [...new Set(index.subarray(part.start, part.start + part.count))].sort((a, b) => a - b), pieces = [];
  for (const i of ids) {
    const own = pieces.at(-1);
    if (own && at(i).distanceTo(at(own[0])) < .016) own.push(i);
    else pieces.push([i]);
  }
  const buttons = pieces.map(own => {
    const middle = own.reduce((sum, i) => sum.add(v.fromArray(rest, 3 * i)), new Vector3()).divideScalar(own.length), near = [], share = [], out = new Vector3();
    for (let i = 0; i < cloth; i++) {
      const far = v.fromArray(rest, 3 * i).distanceTo(middle);
      if (far > around) continue;
      near.push(i);
      share.push((1 - (far / around) ** 2) ** 2 + .01);
      out.addScaledVector(v.fromArray(restNormal, 3 * i), share.at(-1));
    }
    const sum = share.reduce((a, b) => a + b, 0), foot = near.reduce((all, i, k) => all.addScaledVector(v.fromArray(rest, 3 * i), share[k] / sum), new Vector3());
    // Across and along the cloth beneath, and out of it.
    const n = out.normalize(), a = new Vector3(1, 0, 0).addScaledVector(n, -n.x).normalize(), b = new Vector3().crossVectors(n, a), place = (p, list) => list.push(p.dot(a), p.dot(b), p.dot(n));
    const beneath = [], lies = [], faces = [];
    for (const i of near) place(at(i).sub(foot), beneath);
    for (const i of own) { place(at(i).sub(foot), lies); place(v.fromArray(restNormal, 3 * i), faces); }
    return { own, near, share: share.map(w => w / sum), beneath, lies, faces };
  }).filter(({ near }) => near.length > 5);
  const spots = new Float64Array(3 * Math.max(0, ...buttons.map(({ near }) => near.length))), foot = new Vector3(), a = new Vector3(), b = new Vector3(), n = new Vector3(), to = new Vector3();
  return function hold() {
    const { position: { array: p }, normal: { array: l } } = mesh.geometry.attributes;
    for (const { own, near, share, beneath, lies, faces } of buttons) {
      foot.set(0, 0, 0); a.set(0, 0, 0); b.set(0, 0, 0);
      near.forEach((i, k) => {
        const m = blended(bones, joints, weights, i), x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
        v.set(m[0] * x + m[3] * y + m[6] * z + m[9], m[1] * x + m[4] * y + m[7] * z + m[10], m[2] * x + m[5] * y + m[8] * z + m[11]).toArray(spots, 3 * k);
        foot.addScaledVector(v, share[k]);
        a.addScaledVector(v, share[k] * beneath[3 * k]);
        b.addScaledVector(v, share[k] * beneath[3 * k + 1]);
      });
      // Turn both ways by as much where the cloth is pulled askew.
      a.normalize(); b.normalize();
      if (n.crossVectors(a, b).lengthSq() < 1e-4) continue;
      n.normalize();
      const s = to.addVectors(a, b).normalize().clone(), d = to.subVectors(a, b).normalize();
      a.addVectors(s, d).normalize();
      b.subVectors(s, d).normalize();
      let lift = 0;
      const right = .4 * Math.max(...share);
      near.forEach((_, k) => { if (share[k] > right) lift = Math.max(lift, v.fromArray(spots, 3 * k).sub(foot).dot(n) - beneath[3 * k + 2]); });
      foot.addScaledVector(n, Math.min(most, lift));
      own.forEach((i, k) => {
        const m = blended(bones, joints, weights, i), q = 3 * i;
        for (const [list, from, far] of [[p, lies, 1], [l, faces, 0]]) {
          const [x, y, z] = [list[q], list[q + 1], list[q + 2]];
          v.set(0, 0, 0).addScaledVector(a, from[3 * k]).addScaledVector(b, from[3 * k + 1]).addScaledVector(n, from[3 * k + 2]).addScaledVector(foot, far);
          shift(list, q, m, v.x - m[0] * x - m[3] * y - m[6] * z - far * m[9], v.y - m[1] * x - m[4] * y - m[7] * z - far * m[10], v.z - m[2] * x - m[5] * y - m[8] * z - far * m[11]);
        }
      });
    }
  };
}
